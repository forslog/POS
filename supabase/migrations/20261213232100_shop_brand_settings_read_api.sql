-- Read/write API for shop brand settings; never expose the full organizations.settings document.
create or replace function public.pos_update_shop_brand_settings(
  p_organization_id uuid,
  p_settings jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_actor_uid text := auth.uid()::text;
  v_shop_name text;
  v_logo_url text;
begin
  if auth.uid() is null
     or not (
       private.is_system_owner()
       or private.has_org_role(p_organization_id, array['owner','admin']::text[])
     ) then
    raise exception using errcode = '42501', message = 'shop_settings_forbidden';
  end if;

  if jsonb_typeof(p_settings) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'shop_settings_object_required';
  end if;

  if exists (
    select 1
    from jsonb_object_keys(p_settings) as supplied(key)
    where supplied.key not in (
      'shopName','tagline','logoUrl','wilaya','commune','address','phone',
      'email','nif','rc','receiptHeaderNote','receiptFooterNote','showLogoOnReceipt','updatedAt'
    )
  ) then
    raise exception using errcode = '22023', message = 'shop_settings_unknown_field';
  end if;

  v_shop_name := btrim(coalesce(p_settings->>'shopName',''));
  v_logo_url := btrim(coalesce(p_settings->>'logoUrl',''));

  if v_shop_name = '' or char_length(v_shop_name) > 80 then
    raise exception using errcode = '22023', message = 'shop_name_invalid';
  end if;
  if char_length(coalesce(p_settings->>'tagline','')) > 140
     or char_length(coalesce(p_settings->>'wilaya','')) > 60
     or char_length(coalesce(p_settings->>'commune','')) > 60
     or char_length(coalesce(p_settings->>'address','')) > 160
     or char_length(coalesce(p_settings->>'phone','')) > 40
     or char_length(coalesce(p_settings->>'email','')) > 100
     or char_length(coalesce(p_settings->>'nif','')) > 40
     or char_length(coalesce(p_settings->>'rc','')) > 40
     or char_length(coalesce(p_settings->>'receiptHeaderNote','')) > 100
     or char_length(coalesce(p_settings->>'receiptFooterNote','')) > 120 then
    raise exception using errcode = '22023', message = 'shop_settings_field_too_long';
  end if;

  if p_settings ? 'showLogoOnReceipt'
     and jsonb_typeof(p_settings->'showLogoOnReceipt') is distinct from 'boolean' then
    raise exception using errcode = '22023', message = 'shop_logo_flag_invalid';
  end if;

  if octet_length(v_logo_url) > 1700000
     or (v_logo_url <> '' and not (
       v_logo_url ~* '^https://[^[:space:]]+$'
       or v_logo_url ~* '^http://localhost(:[0-9]+)?(/[^[:space:]]*)?$'
       or (left(v_logo_url,1) = '/' and left(v_logo_url,2) <> '//')
       or v_logo_url ~* '^data:image/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$'
     )) then
    raise exception using errcode = '22023', message = 'shop_logo_url_invalid';
  end if;

  select coalesce(o.settings->'shop_brand','{}'::jsonb)
    into v_before
  from public.organizations o
  where o.id = p_organization_id
    and o.status = 'active'
    and o.deleted_at is null
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'organization_not_found_or_inactive';
  end if;

  v_after := jsonb_build_object(
    'shopName', v_shop_name,
    'tagline', btrim(coalesce(p_settings->>'tagline','')),
    'logoUrl', v_logo_url,
    'wilaya', btrim(coalesce(p_settings->>'wilaya','')),
    'commune', btrim(coalesce(p_settings->>'commune','')),
    'address', btrim(coalesce(p_settings->>'address','')),
    'phone', btrim(coalesce(p_settings->>'phone','')),
    'email', btrim(coalesce(p_settings->>'email','')),
    'nif', btrim(coalesce(p_settings->>'nif','')),
    'rc', btrim(coalesce(p_settings->>'rc','')),
    'receiptHeaderNote', btrim(coalesce(p_settings->>'receiptHeaderNote','')),
    'receiptFooterNote', btrim(coalesce(p_settings->>'receiptFooterNote','')),
    'showLogoOnReceipt', coalesce((p_settings->>'showLogoOnReceipt')::boolean,false),
    'updatedAt', now()
  );

  update public.organizations
  set settings = jsonb_set(coalesce(settings,'{}'::jsonb),'{shop_brand}',v_after,true),
      updated_at = now()
  where id = p_organization_id;

  insert into public.audit_logs(
    organization_id, actor_uid, action, entity_type, entity_id, before_data, after_data
  ) values (
    p_organization_id, v_actor_uid, 'shop_brand.updated', 'organization_settings',
    p_organization_id, v_before, v_after
  );

  return v_after;
end;
$$;

create or replace function public.pos_get_shop_brand_settings(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null
     or not (
       private.is_system_owner()
       or private.has_org_role(p_organization_id, array['owner','admin']::text[])
     ) then
    raise exception using errcode = '42501', message = 'shop_settings_forbidden';
  end if;

  select jsonb_build_object(
    'organization_name', o.name,
    'shop_brand', jsonb_build_object('shopName', o.name) || coalesce(o.settings->'shop_brand','{}'::jsonb)
  )
  into v_result
  from public.organizations o
  where o.id = p_organization_id
    and o.status = 'active'
    and o.deleted_at is null;

  if v_result is null then
    raise exception using errcode = 'P0002', message = 'organization_not_found_or_inactive';
  end if;

  return v_result;
end;
$$;

revoke all on function public.pos_update_shop_brand_settings(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.pos_update_shop_brand_settings(uuid,jsonb) to authenticated;
revoke all on function public.pos_get_shop_brand_settings(uuid) from public, anon, authenticated;
grant execute on function public.pos_get_shop_brand_settings(uuid) to authenticated;
