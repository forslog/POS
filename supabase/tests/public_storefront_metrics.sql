-- Rollback-only regression test for public storefront availability and privacy.
-- Exact stock, order throughput and purchased quantities must never be exposed.
-- The fixture proves that private stock is reduced to a boolean availability signal.
begin;

create temporary table public_storefront_metrics_fixture (
  organization_id uuid not null,
  organization_slug text not null,
  store_id uuid not null,
  warehouse_id uuid not null,
  product_id uuid
) on commit drop;

insert into pg_temp.public_storefront_metrics_fixture (
  organization_id, organization_slug, store_id, warehouse_id
)
select o.id, o.slug, s.id, w.id
from public.organizations o
join public.stores s
  on s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
join public.warehouses w
  on w.organization_id = o.id and w.store_id = s.id and w.status = 'active'
join public.delivery_zones z
  on z.organization_id = o.id and z.is_active = true and z.country_code = o.country_code
where o.status = 'active' and o.deleted_at is null
order by o.created_at
limit 1;

do $$
declare
  f record;
  v_product_id uuid;
begin
  select * into f from pg_temp.public_storefront_metrics_fixture;
  if not found then
    raise exception 'Expected an active organization/store/warehouse/delivery-zone fixture';
  end if;

  update public.organizations
  set public_storefront_enabled = true
  where id = f.organization_id;

  insert into public.products (
    organization_id, sku, name, description, product_type, unit,
    track_stock, allow_negative_stock, is_active, metadata, category,
    unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public, is_demo
  ) values (
    f.organization_id,
    'TEST-PUBLIC-AVAILABILITY-' || replace(gen_random_uuid()::text, '-', ''),
    'Temporary storefront availability fixture',
    'Rollback-only SQL test fixture',
    'standard',
    'pièce',
    true,
    false,
    true,
    '{}'::jsonb,
    'Test',
    1000,
    0,
    1900,
    false,
    true,
    false
  ) returning id into v_product_id;

  insert into public.stock_balances (
    organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved
  ) values (
    f.organization_id, f.warehouse_id, v_product_id, 12, 3
  );

  update pg_temp.public_storefront_metrics_fixture
  set product_id = v_product_id
  where organization_id = f.organization_id;
end;
$$;

grant select on public_storefront_metrics_fixture to anon;
set local role anon;

do $$
declare
  f record;
  v_payload jsonb;
  v_product jsonb;
  v_key text;
  v_forbidden text[] := array[
    'available_stock', 'stock_by_store', 'active_order_qty', 'purchased_qty',
    'track_stock', 'allow_negative_stock', 'cost_price_minor'
  ];
begin
  if has_table_privilege('anon', 'public.stock_balances', 'SELECT')
     or has_table_privilege('anon', 'public.sale_lines', 'SELECT')
     or has_table_privilege('anon', 'public.web_orders', 'SELECT')
     or has_table_privilege('anon', 'public.web_order_lines', 'SELECT') then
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

  if jsonb_typeof(v_product->'is_available') <> 'boolean'
     or v_product->'is_available' <> 'true'::jsonb then
    raise exception 'Expected stock-positive product to expose only is_available=true: %', v_product;
  end if;

  if jsonb_typeof(v_product->'availability_by_store') <> 'object'
     or v_product->'availability_by_store'->f.store_id::text <> 'true'::jsonb then
    raise exception 'Expected per-store boolean availability without quantities: %', v_product;
  end if;

  foreach v_key in array v_forbidden loop
    if v_product ? v_key then
      raise exception 'Public storefront leaks internal stock/order/sales field %: %', v_key, v_product;
    end if;
  end loop;
end;
$$;

reset role;
rollback;
