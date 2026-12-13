-- Rollback-only verification of public storefront product metrics and the anon security boundary.
-- A temporary non-demo product and stock balance are inserted inside this transaction and rolled back.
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
  v_open_order_id uuid;
  v_delivered_order_id uuid;
  v_sale_id uuid;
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
    'TEST-PUBLIC-METRICS-' || replace(gen_random_uuid()::text, '-', ''),
    'Temporary storefront metrics fixture',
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

  insert into public.web_orders (
    organization_id, store_id, order_number, status, delivery_status,
    currency, subtotal_minor, total_minor, idempotency_key,
    customer_snapshot, shipping_snapshot, address_snapshot
  ) values (
    f.organization_id, f.store_id, 'TEST-METRICS-OPEN-' || substr(gen_random_uuid()::text, 1, 8),
    'accepted', 'assigned', 'DZD', 4000, 4000, 'test-metrics-open-' || gen_random_uuid()::text,
    '{}'::jsonb, '{}'::jsonb, '{}'::jsonb
  ) returning id into v_open_order_id;

  insert into public.web_order_lines (
    organization_id, order_id, product_id, name_snapshot, quantity, unit_price_minor, line_total_minor
  ) values (
    f.organization_id, v_open_order_id, v_product_id, 'Temporary storefront metrics fixture', 4, 1000, 4000
  );

  insert into public.web_orders (
    organization_id, store_id, order_number, status, delivery_status,
    currency, subtotal_minor, total_minor, idempotency_key,
    customer_snapshot, shipping_snapshot, address_snapshot
  ) values (
    f.organization_id, f.store_id, 'TEST-METRICS-DELIVERED-' || substr(gen_random_uuid()::text, 1, 8),
    'completed', 'delivered', 'DZD', 2000, 2000, 'test-metrics-delivered-' || gen_random_uuid()::text,
    '{}'::jsonb, '{}'::jsonb, '{}'::jsonb
  ) returning id into v_delivered_order_id;

  insert into public.web_order_lines (
    organization_id, order_id, product_id, name_snapshot, quantity, unit_price_minor, line_total_minor
  ) values (
    f.organization_id, v_delivered_order_id, v_product_id, 'Temporary storefront metrics fixture', 2, 1000, 2000
  );

  insert into public.sales (
    organization_id, store_id, sale_number, status, channel, currency,
    subtotal_minor, total_minor, idempotency_key, created_by, finalized_at
  ) values (
    f.organization_id, f.store_id, 'TEST-METRICS-SALE-' || substr(gen_random_uuid()::text, 1, 8),
    'completed', 'pos', 'DZD', 3000, 3000, 'test-metrics-sale-' || gen_random_uuid()::text,
    'test-fixture', now()
  ) returning id into v_sale_id;

  insert into public.sale_lines (
    organization_id, sale_id, product_id, name_snapshot, quantity, unit_price_minor, line_total_minor
  ) values (
    f.organization_id, v_sale_id, v_product_id, 'Temporary storefront metrics fixture', 3, 1000, 3000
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
begin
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

  if (v_product->>'available_stock')::numeric <> 9
     or (v_product->'stock_by_store'->>f.store_id::text)::numeric <> 9
     or (v_product->>'active_order_qty')::numeric <> 4
     or (v_product->>'purchased_qty')::numeric <> 5 then
    raise exception 'Unexpected stock/order/purchased values in storefront payload: %', v_product;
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
