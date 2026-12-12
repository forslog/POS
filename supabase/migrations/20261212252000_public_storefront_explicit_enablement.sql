alter table public.organizations
  add column if not exists public_storefront_enabled boolean not null default false;

alter table public.products
  add column if not exists is_demo boolean not null default false;

update public.products
set is_demo = true, version = version + 1, updated_at = now()
where is_demo = false
  and (
    sku like 'DEMO-%'
    or metadata ->> 'demo' = 'true'
    or description ilike '%fictif de démonstration%'
  );

create or replace function private.enforce_demo_product_flag()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.sku like 'DEMO-%' or new.metadata ->> 'demo' = 'true' then
    new.is_demo := true;
  end if;
  return new;
end;
$$;

drop trigger if exists products_enforce_demo_flag on public.products;
create trigger products_enforce_demo_flag
before insert or update of sku, metadata, is_demo
on public.products
for each row execute function private.enforce_demo_product_flag();

create or replace function private.guard_public_web_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.idempotency_key like 'web:%' then
    if not exists (
      select 1 from public.organizations o
      where o.id = new.organization_id
        and o.status = 'active'
        and o.deleted_at is null
        and o.public_storefront_enabled = true
    ) then
      raise exception 'public_storefront_not_enabled' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.stores s
      where s.organization_id = new.organization_id
        and s.id = new.store_id
        and s.status = 'active'
        and s.deleted_at is null
    ) then
      raise exception 'public_storefront_store_unavailable' using errcode = 'P0002';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists web_orders_require_public_storefront on public.web_orders;
create trigger web_orders_require_public_storefront
before insert on public.web_orders
for each row execute function private.guard_public_web_order();

create or replace function private.guard_public_web_order_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_key text;
  v_is_demo boolean;
begin
  select o.idempotency_key into v_order_key
  from public.web_orders o
  where o.organization_id = new.organization_id and o.id = new.order_id;

  if v_order_key like 'web:%' then
    select p.is_demo into v_is_demo
    from public.products p
    where p.organization_id = new.organization_id and p.id = new.product_id;

    if coalesce(v_is_demo, true) then
      raise exception 'demo_product_not_orderable' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists web_order_lines_reject_demo_products on public.web_order_lines;
create trigger web_order_lines_reject_demo_products
before insert on public.web_order_lines
for each row execute function private.guard_public_web_order_line();

create or replace function public.pos_set_public_storefront_enabled(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid;
  v_slug text;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_enabled is null then raise exception 'publication_state_required' using errcode = '22023'; end if;

  select m.organization_id into v_org
  from public.organization_members m
  where m.firebase_uid = v_uid
    and m.is_active = true and m.status = 'active'
    and m.role in ('owner','admin')
  order by m.created_at
  limit 1;

  if v_org is null then raise exception 'storefront_publication_permission_denied' using errcode = '42501'; end if;

  if p_enabled then
    if not exists (
      select 1 from public.stores s
      where s.organization_id = v_org and s.status = 'active' and s.deleted_at is null
    ) then raise exception 'active_store_required' using errcode = '23514'; end if;

    if not exists (
      select 1 from public.products p
      where p.organization_id = v_org and p.is_public = true
        and p.is_active = true and p.is_demo = false and p.deleted_at is null
    ) then raise exception 'public_product_required' using errcode = '23514'; end if;

    if not exists (
      select 1 from public.delivery_zones z
      join public.organizations o on o.id = z.organization_id
      where z.organization_id = v_org and z.is_active = true
        and z.country_code = o.country_code
    ) then raise exception 'active_delivery_zone_required' using errcode = '23514'; end if;
  end if;

  update public.organizations
  set public_storefront_enabled = p_enabled, updated_at = now()
  where id = v_org
  returning slug into v_slug;

  insert into public.audit_logs (
    organization_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    v_org, v_uid,
    case when p_enabled then 'storefront.enabled' else 'storefront.disabled' end,
    'organization', v_org,
    jsonb_build_object('public_storefront_enabled',p_enabled)
  );

  return jsonb_build_object('organization_id',v_org,'slug',v_slug,'public_storefront_enabled',p_enabled);
end;
$$;

create or replace function public.pos_list_public_storefronts()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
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
    and exists (
      select 1 from public.products p
      where p.organization_id = o.id and p.is_public = true
        and p.is_active = true and p.is_demo = false and p.deleted_at is null
    )
    and exists (
      select 1 from public.delivery_zones z
      where z.organization_id = o.id and z.is_active = true and z.country_code = o.country_code
    )
$$;

create or replace function public.pos_get_public_storefront(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'organization', jsonb_build_object(
      'id', o.id, 'name', o.name, 'slug', o.slug,
      'currency', o.currency, 'country_code', o.country_code
    ),
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.name),'[]'::jsonb)
      from public.stores s
      where s.organization_id=o.id and s.status='active' and s.deleted_at is null
    ),
    'delivery_zones', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',z.id,'name',z.name,'country_code',z.country_code,
        'regions',z.regions,'price_minor',z.price_minor
      ) order by z.name),'[]'::jsonb)
      from public.delivery_zones z
      where z.organization_id=o.id and z.is_active=true and z.country_code=o.country_code
    ),
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',p.id,'sku',p.sku,'name',p.name,'description',p.description,
        'category',p.category,'unit',p.unit,'unit_price_minor',p.unit_price_minor,
        'tax_bps',p.tax_bps,
        'metadata',jsonb_strip_nulls(jsonb_build_object('image_url',p.metadata->>'image_url'))
      ) order by p.name),'[]'::jsonb)
      from public.products p
      where p.organization_id=o.id and p.is_public=true and p.is_active=true
        and p.is_demo=false and p.deleted_at is null
    )
  )
  from public.organizations o
  where lower(o.slug)=lower(trim(p_slug))
    and o.status='active' and o.deleted_at is null
    and o.public_storefront_enabled=true
    and exists (
      select 1 from public.stores s
      where s.organization_id=o.id and s.status='active' and s.deleted_at is null
    )
    and exists (
      select 1 from public.products p
      where p.organization_id=o.id and p.is_public=true and p.is_active=true
        and p.is_demo=false and p.deleted_at is null
    )
    and exists (
      select 1 from public.delivery_zones z
      where z.organization_id=o.id and z.is_active=true and z.country_code=o.country_code
    )
  limit 1
$$;

revoke all on table public.organizations from anon;
revoke all on table public.products from anon;
revoke all on function public.pos_set_public_storefront_enabled(boolean) from public, anon, authenticated;
grant execute on function public.pos_set_public_storefront_enabled(boolean) to authenticated;
revoke all on function public.pos_list_public_storefronts() from public, anon, authenticated;
revoke all on function public.pos_get_public_storefront(text) from public, anon, authenticated;
grant execute on function public.pos_list_public_storefronts() to anon, authenticated;
grant execute on function public.pos_get_public_storefront(text) to anon, authenticated;

revoke all on function private.enforce_demo_product_flag() from public, anon, authenticated;
revoke all on function private.guard_public_web_order() from public, anon, authenticated;
revoke all on function private.guard_public_web_order_line() from public, anon, authenticated;
