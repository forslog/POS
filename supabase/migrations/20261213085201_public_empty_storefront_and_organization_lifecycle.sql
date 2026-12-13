-- A published storefront is a public presence, not a guarantee that checkout is configured.
-- Active stores are required; products and delivery zones are optional. Checkout validates its own prerequisites.
CREATE OR REPLACE FUNCTION public.pos_set_public_storefront_enabled(p_organization_id uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_slug text;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_organization_id is null or p_enabled is null then
    raise exception 'publication_scope_required' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = p_organization_id
      and m.firebase_uid = v_uid
      and m.is_active = true and m.status = 'active'
      and m.role in ('owner','admin')
  ) then
    raise exception 'storefront_publication_permission_denied' using errcode = '42501';
  end if;

  if p_enabled then
    if not exists (
      select 1 from public.stores s
      where s.organization_id = p_organization_id and s.status = 'active' and s.deleted_at is null
    ) then raise exception 'active_store_required' using errcode = '23514'; end if;

end if;

  update public.organizations
  set public_storefront_enabled = p_enabled, updated_at = now()
  where id = p_organization_id
  returning slug into v_slug;

  insert into public.audit_logs (
    organization_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    p_organization_id, v_uid,
    case when p_enabled then 'storefront.enabled' else 'storefront.disabled' end,
    'organization', p_organization_id,
    jsonb_build_object('public_storefront_enabled',p_enabled)
  );

  return jsonb_build_object(
    'organization_id',p_organization_id,'slug',v_slug,
    'public_storefront_enabled',p_enabled
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_list_public_storefronts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'organization_id', o.id,
    'organization_name', o.name,
    'slug', o.slug,
    'currency', o.currency,
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id,'name', s.name) order by s.name), '[]'::jsonb)
      from public.stores s
      where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
    )
  ) order by o.name), '[]'::jsonb)
  from public.organizations o
  where o.status = 'active'
    and o.deleted_at is null
    and o.public_storefront_enabled = true
    and exists (
      select 1 from public.stores s
      where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
    )
$function$;

CREATE OR REPLACE FUNCTION public.pos_get_public_storefront(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'organization', jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'currency', o.currency, 'country_code', o.country_code),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name), '[]'::jsonb) from public.stores s where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null),
    'delivery_zones', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'country_code', z.country_code, 'regions', z.regions, 'price_minor', z.price_minor) order by z.name), '[]'::jsonb) from public.delivery_zones z where z.organization_id = o.id and z.is_active = true and z.country_code = o.country_code),
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'sku', p.sku, 'name', p.name, 'description', p.description, 'category', p.category, 'unit', p.unit,
      'unit_price_minor', p.unit_price_minor, 'tax_bps', p.tax_bps, 'track_stock', p.track_stock, 'allow_negative_stock', p.allow_negative_stock,
      'available_stock', coalesce((select sum(greatest(b.quantity_on_hand - b.quantity_reserved, 0)) from public.stock_balances b join public.warehouses w on w.organization_id = b.organization_id and w.id = b.warehouse_id where b.organization_id = o.id and b.product_id = p.id and w.status = 'active'), 0),
      'stock_by_store', coalesce((select jsonb_object_agg(sw.store_id::text, sw.store_qty) from (select w.store_id, sum(greatest(b.quantity_on_hand - b.quantity_reserved, 0)) as store_qty from public.stock_balances b join public.warehouses w on w.organization_id = b.organization_id and w.id = b.warehouse_id where b.organization_id = o.id and b.product_id = p.id and w.status = 'active' and w.store_id is not null group by w.store_id) sw), '{}'::jsonb),
      'active_order_qty', coalesce((select sum(wol.quantity) from public.web_order_lines wol join public.web_orders wo on wo.organization_id = wol.organization_id and wo.id = wol.order_id where wol.organization_id = o.id and wol.product_id = p.id and wo.status in ('placed', 'accepted', 'preparing', 'ready_for_dispatch') and coalesce(wo.delivery_status, 'not_scheduled') not in ('delivered', 'returned_to_store')), 0),
      'purchased_qty', (coalesce((select sum(sl.quantity) from public.sale_lines sl join public.sales s on s.organization_id = sl.organization_id and s.id = sl.sale_id where sl.organization_id = o.id and sl.product_id = p.id and s.status = 'completed'), 0) + coalesce((select sum(wol.quantity) from public.web_order_lines wol join public.web_orders wo on wo.organization_id = wol.organization_id and wo.id = wol.order_id where wol.organization_id = o.id and wol.product_id = p.id and wo.status not in ('cancelled', 'rejected') and (wo.status in ('completed', 'delivered') or wo.delivery_status = 'delivered')), 0)),
      'metadata', jsonb_strip_nulls(jsonb_build_object('image_url', p.metadata->>'image_url'))
    ) order by p.name), '[]'::jsonb) from public.products p where p.organization_id = o.id and p.is_public = true and p.is_active = true and p.is_demo = false and p.deleted_at is null)
  )
  from public.organizations o where lower(o.slug) = lower(trim(p_slug)) and o.status = 'active' and o.deleted_at is null and o.public_storefront_enabled = true
    and exists (select 1 from public.stores s where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null)
  limit 1
$function$;

-- Soft archive / restore is system-owner-only. Financial and operational history is preserved.
create or replace function public.pos_archive_organization(p_organization_id uuid, p_confirmation_slug text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_org public.organizations%rowtype; v_actor text := auth.uid()::text;
begin
  if not private.is_system_owner() then raise exception 'system_owner_required' using errcode='42501'; end if;
  if p_organization_id is null or nullif(trim(p_confirmation_slug),'') is null then
    raise exception 'organization_archive_confirmation_required' using errcode='22023';
  end if;
  select * into v_org from public.organizations where id=p_organization_id for update;
  if not found then raise exception 'organization_not_found' using errcode='P0002'; end if;
  if lower(v_org.slug) <> lower(trim(p_confirmation_slug)) then
    raise exception 'organization_slug_confirmation_mismatch' using errcode='22023';
  end if;
  if v_org.deleted_at is not null or v_org.status='archived' then
    return jsonb_build_object('organization_id',v_org.id,'status','archived','already_archived',true);
  end if;
  update public.organizations set status='archived', deleted_at=now(), public_storefront_enabled=false, updated_at=now()
  where id=p_organization_id;
  update public.organization_members set is_active=false, status='suspended', updated_at=now()
  where organization_id=p_organization_id and (is_active=true or status='active');
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(p_organization_id,v_actor,'organization.archived','organization',p_organization_id,
    jsonb_build_object('slug',v_org.slug,'previous_status',v_org.status,'deleted_at',now()));
  return jsonb_build_object('organization_id',p_organization_id,'slug',v_org.slug,'status','archived','preserved_history',true);
end;
$$;
revoke all on function public.pos_archive_organization(uuid,text) from public,anon,authenticated;
grant execute on function public.pos_archive_organization(uuid,text) to authenticated;

create or replace function public.pos_restore_organization(p_organization_id uuid, p_confirmation_slug text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_org public.organizations%rowtype; v_actor text := auth.uid()::text;
begin
  if not private.is_system_owner() then raise exception 'system_owner_required' using errcode='42501'; end if;
  select * into v_org from public.organizations where id=p_organization_id for update;
  if not found then raise exception 'organization_not_found' using errcode='P0002'; end if;
  if lower(v_org.slug) <> lower(trim(coalesce(p_confirmation_slug,''))) then
    raise exception 'organization_slug_confirmation_mismatch' using errcode='22023';
  end if;
  if v_org.deleted_at is null and v_org.status='active' then
    return jsonb_build_object('organization_id',v_org.id,'status','active','already_active',true);
  end if;
  update public.organizations set status='active', deleted_at=null, updated_at=now() where id=p_organization_id;
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(p_organization_id,v_actor,'organization.restored','organization',p_organization_id,
    jsonb_build_object('slug',v_org.slug,'restored_at',now()));
  return jsonb_build_object('organization_id',p_organization_id,'slug',v_org.slug,'status','active',
    'memberships_require_reactivation',true);
end;
$$;
revoke all on function public.pos_restore_organization(uuid,text) from public,anon,authenticated;
grant execute on function public.pos_restore_organization(uuid,text) to authenticated;

-- A dry-run only. A real merge is intentionally blocked until every FK, unique key,
-- ledger reference and sync identity has an explicit mapping/transactional migration.
create or replace function public.pos_preview_organization_merge(p_source_organization_id uuid,p_target_organization_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_source public.organizations%rowtype; v_target public.organizations%rowtype;
  v_item record; v_count bigint; v_impacts jsonb := '[]'::jsonb; v_total bigint := 0;
begin
  if not private.is_system_owner() then raise exception 'system_owner_required' using errcode='42501'; end if;
  if p_source_organization_id is null or p_target_organization_id is null or p_source_organization_id=p_target_organization_id then
    raise exception 'invalid_organization_merge_pair' using errcode='22023';
  end if;
  select * into v_source from public.organizations where id=p_source_organization_id;
  select * into v_target from public.organizations where id=p_target_organization_id;
  if v_source.id is null or v_target.id is null then raise exception 'organization_not_found' using errcode='P0002'; end if;
  for v_item in
    select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_schema=c.table_schema and t.table_name=c.table_name and t.table_type='BASE TABLE'
    where c.table_schema='public' and c.column_name='organization_id'
    order by c.table_name
  loop
    execute format('select count(*) from public.%I where organization_id=$1',v_item.table_name)
      into v_count using p_source_organization_id;
    if v_count>0 then
      v_impacts := v_impacts || jsonb_build_array(jsonb_build_object('table',v_item.table_name,'rows',v_count));
      v_total := v_total + v_count;
    end if;
  end loop;
  return jsonb_build_object('source',jsonb_build_object('id',v_source.id,'name',v_source.name,'slug',v_source.slug),
    'target',jsonb_build_object('id',v_target.id,'name',v_target.name,'slug',v_target.slug),
    'source_rows',v_total,'impact',v_impacts,'can_merge',false,
    'status','blocked_pending_domain_mapping',
    'reason','Fusion non destructive indisponible tant que les références inter-tables, contraintes uniques, ventes, commandes, stocks, utilisateurs et outbox ne disposent pas de mappings transactionnels validés.');
end;
$$;
revoke all on function public.pos_preview_organization_merge(uuid,uuid) from public,anon,authenticated;
grant execute on function public.pos_preview_organization_merge(uuid,uuid) to authenticated;
