-- Rollback-only verification of public storefront product metrics and the anon security boundary.
-- Temporarily publish an existing demo fixture inside this transaction; all changes are rolled back.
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
  on p.organization_id = o.id and p.is_demo = true and p.deleted_at is null
where o.status = 'active'
  and o.deleted_at is null
order by o.created_at, p.created_at
limit 1;

do $$
declare
  f record;
begin
  select * into f from pg_temp.public_storefront_metrics_fixture;
  if not found then
    raise exception 'Expected an existing organization/store/zone/demo-product fixture';
  end if;

  update public.organizations
  set public_storefront_enabled = true
  where id = f.organization_id;

  update public.products
  set is_demo = false, is_public = true, is_active = true
  where organization_id = f.organization_id and id = f.product_id;
end;
$$;

grant select on public_storefront_metrics_fixture to anon;
set local role anon;

do $$
declare
  f record;
  v_payload jsonb;
  v_product jsonb;
begin
  -- Anonymous users must never query internal ledgers directly.
  if has_table_privilege('anon', 'public.stock_balances', 'SELECT')
     or has_table_privilege('anon', 'public.sale_lines', 'SELECT')
     or has_table_privilege('anon', 'public.web_orders', 'SELECT') then
    raise exception 'anon unexpectedly retains direct SELECT privileges on internal stock/order/sale tables';
  end if;

  select * into f from pg_temp.public_storefront_metrics_fixture;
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

  if jsonb_typeof(v_product->'available_stock') <> 'number'
     or jsonb_typeof(v_product->'active_order_qty') <> 'number'
     or jsonb_typeof(v_product->'purchased_qty') <> 'number'
     or jsonb_typeof(v_product->'stock_by_store') <> 'object' then
    raise exception 'Storefront metrics have unexpected JSON types: %', v_product;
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
