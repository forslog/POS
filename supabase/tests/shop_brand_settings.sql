-- Rollback-only regression for organization-scoped shop brand settings and public projection.
begin;

create temporary table shop_brand_settings_fixture on commit drop as
select o.id as organization_id, o.slug, m.firebase_uid
from public.organizations o
join public.organization_members m
  on m.organization_id=o.id and m.is_active=true and m.status='active'
join public.stores s
  on s.organization_id=o.id and s.status='active' and s.deleted_at is null
where o.status='active' and o.deleted_at is null
  and o.public_storefront_enabled=true
  and m.role in ('owner','admin')
order by o.created_at
limit 1;

do $$
begin
  if not exists (
    select 1 from storage.buckets b
    where b.id='product-images' and b.public=true
      and b.allowed_mime_types @> array['image/png','image/jpeg','image/webp','image/avif']::text[]
  ) then
    raise exception 'public_shop_logo_bucket_not_configured';
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname='product_images_upload_manager' and cmd='INSERT'
      and roles @> array['authenticated']::name[]
  ) then
    raise exception 'organization_scoped_logo_upload_policy_missing';
  end if;
end;
$$;

grant select on shop_brand_settings_fixture to authenticated;
set local role authenticated;

do $$
declare
  f record;
  v_saved jsonb;
  v_payload jsonb;
  v_public_brand jsonb;
begin
  select * into f from pg_temp.shop_brand_settings_fixture;
  if not found then
    raise exception 'TEST_REQUIRES_ACTIVE_PUBLIC_STOREFRONT_ADMIN';
  end if;

  perform set_config('request.jwt.claim.sub',f.firebase_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',f.firebase_uid,'role','authenticated')::text,true);

  if has_function_privilege('anon','public.pos_update_shop_brand_settings(uuid,jsonb)','EXECUTE')
     or has_function_privilege('anon','public.pos_get_shop_brand_settings(uuid)','EXECUTE') then
    raise exception 'anon_must_not_access_private_shop_settings';
  end if;
  if not has_function_privilege('authenticated','public.pos_update_shop_brand_settings(uuid,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_get_shop_brand_settings(uuid)','EXECUTE') then
    raise exception 'authenticated_shop_settings_rpc_execute_missing';
  end if;

  v_saved := public.pos_update_shop_brand_settings(f.organization_id,jsonb_build_object(
    'shopName','Test Brand',
    'tagline','Public tagline',
    'headerTitle','Bienvenue chez Test Brand',
    'headerSubtitle','Présentation publique',
    'logoUrl','https://example.invalid/logo.webp',
    'wilaya','Oran',
    'commune','Oran Centre',
    'address','Test public address',
    'phone','0550000000',
    'email','shop@example.invalid',
    'nif','PRIVATE-NIF-TEST',
    'rc','PRIVATE-RC-TEST',
    'receiptHeaderNote','PRIVATE-HEADER',
    'receiptFooterNote','PRIVATE-FOOTER',
    'showLogoOnReceipt',true,
    'updatedAt','client-controlled-value'
  ));

  if v_saved->>'shopName' <> 'Test Brand'
     or v_saved->>'headerTitle' <> 'Bienvenue chez Test Brand'
     or v_saved->>'headerSubtitle' <> 'Présentation publique'
     or v_saved->>'showLogoOnReceipt' <> 'true'
     or v_saved->>'updatedAt' = 'client-controlled-value' then
    raise exception 'shop_brand_rpc_returned_invalid_payload';
  end if;

  if public.pos_get_shop_brand_settings(f.organization_id)->'shop_brand'->>'shopName' <> 'Test Brand' then
    raise exception 'shop_brand_private_read_rpc_failed';
  end if;

  v_payload := public.pos_get_public_storefront(f.slug);
  v_public_brand := v_payload->'organization'->'shop_brand';
  if v_public_brand->>'shop_name' <> 'Test Brand'
     or v_public_brand->>'tagline' <> 'Public tagline'
     or v_public_brand->>'header_title' <> 'Bienvenue chez Test Brand'
     or v_public_brand->>'header_subtitle' <> 'Présentation publique'
     or v_public_brand ? 'nif'
     or v_public_brand ? 'rc'
     or v_public_brand ? 'receiptHeaderNote'
     or v_public_brand ? 'receiptFooterNote' then
    raise exception 'public_shop_brand_projection_leaked_private_fields: %',v_public_brand;
  end if;

  if not exists (
    select 1 from public.audit_logs a
    where a.organization_id=f.organization_id
      and a.actor_uid=f.firebase_uid
      and a.action='shop_brand.updated'
      and a.entity_type='organization_settings'
      and a.entity_id=f.organization_id
      and a.after_data->>'shopName'='Test Brand'
  ) then
    raise exception 'shop_brand_audit_event_missing';
  end if;

  begin
    perform public.pos_update_shop_brand_settings(f.organization_id,
      jsonb_build_object('shopName','Invalid','unexpected_field','must reject'));
    raise exception 'unknown_shop_brand_field_was_accepted';
  exception when sqlstate '22023' then
    null;
  end;

  begin
    perform public.pos_update_shop_brand_settings(f.organization_id,
      jsonb_build_object('shopName','Invalid','logoUrl','data:image/png;base64,AAAA'));
    raise exception 'inline_shop_logo_payload_was_accepted';
  exception when sqlstate '22023' then
    null;
  end;
end;
$$;

reset role;
rollback;
