-- Public storefront exposes availability only, never exact stock or sales metrics.
-- The test runs as anon and leaves no data changes.
begin;

select set_config(
  'pos_test.public_storefront_slug',
  coalesce((
    select slug from public.organizations
    where public_storefront_enabled = true and status = 'active' and deleted_at is null
    order by created_at limit 1
  ), ''),
  true
);

set local role anon;

do $$
declare
  v_slug text := current_setting('pos_test.public_storefront_slug', true);
  v_payload jsonb;
  v_product jsonb;
  v_entry record;
  v_key text;
  v_forbidden text[] := array[
    'available_stock','stock_by_store','active_order_qty','purchased_qty',
    'track_stock','allow_negative_stock','cost_price_minor','unit_cost_minor',
    'margin','supplier_id','sale_lines','web_order_lines'
  ];
begin
  if v_slug is null or v_slug = '' then
    raise notice 'SKIP public storefront payload assertions: no enabled storefront';
    return;
  end if;

  if not has_function_privilege('anon','public.pos_get_public_storefront(text)','EXECUTE') then
    raise exception 'public_storefront_rpc_not_executable_by_anon';
  end if;
  if has_table_privilege('anon','public.stock_balances','SELECT')
     or has_table_privilege('anon','public.stock_movements','SELECT')
     or has_table_privilege('anon','public.sales','SELECT')
     or has_table_privilege('anon','public.sale_lines','SELECT')
     or has_table_privilege('anon','public.web_orders','SELECT')
     or has_table_privilege('anon','public.web_order_lines','SELECT') then
    raise exception 'anon_direct_business_data_read_privilege_detected';
  end if;

  v_payload := public.pos_get_public_storefront(v_slug);
  if v_payload is null then raise exception 'enabled_storefront_payload_missing'; end if;

  for v_product in
    select value from jsonb_array_elements(coalesce(v_payload->'products','[]'::jsonb))
  loop
    foreach v_key in array v_forbidden loop
      if v_product ? v_key then
        raise exception 'public_storefront_leaks_internal_field:%',v_key;
      end if;
    end loop;

    if jsonb_typeof(v_product->'is_available') <> 'boolean' then
      raise exception 'public_product_availability_boolean_missing';
    end if;
    if jsonb_typeof(v_product->'availability_by_store') <> 'object' then
      raise exception 'public_product_store_availability_map_missing';
    end if;
    for v_entry in select key,value from jsonb_each(v_product->'availability_by_store') loop
      if jsonb_typeof(v_entry.value) <> 'boolean' then
        raise exception 'public_store_availability_must_be_boolean:%',v_entry.key;
      end if;
    end loop;
  end loop;
end
$$;

reset role;
rollback;
