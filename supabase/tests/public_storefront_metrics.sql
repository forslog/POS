-- Rollback-only verification for pos_get_public_storefront product metrics and zero-PII/cost exposure.
begin;

create temporary table public_storefront_metrics_fixture on commit drop as
select
  o.id as organization_id,
  o.slug as organization_slug,
  p.id as product_id
from public.organizations o
join public.stores s
  on s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
join public.delivery_zones z
  on z.organization_id = o.id and z.is_active = true and z.country_code = o.country_code
join public.products p
  on p.organization_id = o.id and p.is_public = true and p.is_active = true
  and p.is_demo = false and p.deleted_at is null
where o.status = 'active'
  and o.deleted_at is null
  and o.public_storefront_enabled = true
order by o.created_at, p.created_at
limit 1;

grant select on public_storefront_metrics_fixture to anon;
set local role anon;

do $$
declare
  f record;
  v_payload jsonb;
  v_product jsonb;
begin
  -- Verify anon cannot read raw internal tables directly
  if has_table_privilege('anon', 'public.stock_balances', 'SELECT')
     or has_table_privilege('anon', 'public.sale_lines', 'SELECT')
     or has_table_privilege('anon', 'public.web_orders', 'SELECT') then
    raise exception 'anon unexpectedly retains direct SELECT privileges on internal stock/order/sale tables';
  end if;

  select * into f from pg_temp.public_storefront_metrics_fixture;
  if not found then
    raise notice 'Skipped storefront metrics assertion: no active public storefront fixture present';
    return;
  end if;

  v_payload := public.pos_get_public_storefront(f.organization_slug);
  if v_payload is null then
    raise exception 'Expected non-null storefront payload for active slug %', f.organization_slug;
  end if;

  select item into v_product
  from jsonb_array_elements(v_payload->'products') item
  where (item->>'id')::uuid = f.product_id
  limit 1;

  if v_product is null then
    raise exception 'Expected product % in public storefront payload', f.product_id;
  end if;

  if not (v_product ? 'available_stock'
          and v_product ? 'stock_by_store'
          and v_product ? 'active_order_qty'
          and v_product ? 'purchased_qty'
          and v_product ? 'track_stock'
          and v_product ? 'allow_negative_stock') then
    raise exception 'Missing required storefront stock/order/purchased metrics keys in %', v_product;
  end if;

  if (v_product ? 'cost_price_minor')
     or (v_product ? 'customer_name')
     or (v_product ? 'customer_phone') then
    raise exception 'Internal cost or PII field leaked into public storefront payload: %', v_product;
  end if;
end;
$$;

reset role;
rollback;
