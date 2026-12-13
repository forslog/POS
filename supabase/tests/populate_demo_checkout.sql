-- End-to-end isolated Populate checkout test. All fixtures and changes are rolled back.
begin;
do $test$
declare
  v_org uuid;
  v_store uuid;
  v_uid text;
  v_slug text;
  v_wilaya text;
  v_commune text;
  v_zone_id uuid;
  v_batch uuid;
  v_product uuid;
  v_order_id uuid;
  v_customer_id uuid;
  v_customer_uid text;
  v_movement_id uuid;
  v_cleanup jsonb;
  v_populate jsonb;
  v_order jsonb;
  v_replay jsonb;
  v_checkout_request jsonb;
  v_zone_count integer;
begin
  select o.id, s.id, m.firebase_uid, o.slug, z.regions[1], z.id, coalesce(z.regions[2], 'Aïn El Turk')
    into v_org, v_store, v_uid, v_slug, v_wilaya, v_zone_id, v_commune
  from public.organizations o
  join public.stores s on s.organization_id=o.id
    and s.status='active' and s.deleted_at is null
  join public.warehouses w on w.organization_id=o.id
    and w.store_id=s.id and w.status='active'
  join public.organization_members m on m.organization_id=o.id
    and m.is_active=true and m.status='active' and m.role in ('owner','admin')
  join public.delivery_zones z on z.organization_id=o.id
    and z.is_active=true and z.country_code=o.country_code
    and cardinality(z.regions)>0
  where o.status='active' and o.deleted_at is null
    and not exists (
      select 1 from public.stock_counts c
      where c.organization_id=o.id and c.warehouse_id=w.id and c.status='in_progress'
    )
  order by o.created_at
  limit 1;

  if v_org is null or v_wilaya is null then
    raise exception 'demo_checkout_test_requires_active_org_store_warehouse_admin_and_delivery_zone';
  end if;

  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',v_uid,'role','authenticated','email','populate-checkout-test@example.invalid')::text,true);

  v_populate := public.pos_populate_demo_data(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'preset','small',
    'idempotency_key','populate-demo-checkout-test-20261213'
  ));
  v_batch := (v_populate->>'batch_id')::uuid;

  -- The test toggles the storefront only inside this rollback-only transaction.
  update public.organizations set public_storefront_enabled=true where id=v_org;
  perform public.pos_set_demo_checkout_enabled(v_org,true);

  select p.id into v_product
  from public.products p
  join public.stock_balances b on b.organization_id=p.organization_id and b.product_id=p.id
  where p.organization_id=v_org and p.demo_population_batch_id=v_batch
    and p.is_demo=true and p.is_public=true and p.is_active=true
    and p.deleted_at is null and b.quantity_on_hand-b.quantity_reserved>=1
  order by p.sku
  limit 1;
  if v_product is null then raise exception 'demo_checkout_test_product_with_stock_missing'; end if;

  v_checkout_request := jsonb_build_object(
    'organization_id',v_org,
    'store_id',v_store,
    'demo_batch_id',v_batch,
    'idempotency_key','checkout-test-20261213-001',
    'tracking_token',repeat('a',48),
    'customer_name','Client test Populate',
    'customer_phone','0550000000',
    'wilaya',v_wilaya,
    'commune',v_commune,
    'address_line','Adresse temporaire de test',
    'landmark','Test SQL rollback',
    'fulfillment_mode','home_delivery',
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1))
  );
  update public.delivery_zones
  set regions=array[v_wilaya,v_commune], min_order_minor=999999999, free_threshold_minor=null
  where organization_id=v_org and id=v_zone_id;

  begin
    perform public.pos_create_demo_web_order(v_checkout_request);
    raise exception 'checkout_ignored_delivery_zone_minimum_order';
  exception when invalid_parameter_value then
    null;
  end;

  update public.delivery_zones
  set min_order_minor=0, free_threshold_minor=0, price_minor=35000
  where organization_id=v_org and id=v_zone_id;

  v_order := public.pos_create_demo_web_order(v_checkout_request);
  if v_order->>'shipping_minor' <> '0'
     or v_order->>'total_minor' <> v_order->>'subtotal_minor' then
    raise exception 'free_delivery_threshold_not_applied: %',v_order;
  end if;
  v_order_id := (v_order->>'order_id')::uuid;
  v_replay := public.pos_create_demo_web_order(v_checkout_request);
  if v_replay->>'order_id'<>v_order_id::text or v_replay->>'replayed'<>'true'
    or (select count(*) from public.stock_movements m
        where m.organization_id=v_org and m.source_type='web_order' and m.source_id=v_order_id)<>1 then
    raise exception 'demo_checkout_idempotency_replay_invalid: %',v_replay;
  end if;

  select o.customer_id,c.firebase_uid into v_customer_id,v_customer_uid
  from public.web_orders o
  join public.customers c on c.organization_id=o.organization_id and c.id=o.customer_id
  where o.organization_id=v_org and o.id=v_order_id;

  if not exists (
    select 1 from public.web_orders o
    where o.organization_id=v_org and o.id=v_order_id
      and o.is_demo=true and o.demo_population_batch_id=v_batch
      and o.payment_status='pending_collection'
  ) then raise exception 'demo_checkout_order_missing_lineage_or_cod_state'; end if;
  if not exists (
    select 1 from public.web_order_lines l
    where l.organization_id=v_org and l.order_id=v_order_id
      and l.is_demo=true and l.demo_population_batch_id=v_batch
  ) then raise exception 'demo_checkout_line_missing_lineage'; end if;
  if v_customer_id is null or v_customer_uid is null or v_customer_uid=v_uid
     or not exists (
       select 1 from public.customers c
       where c.organization_id=v_org and c.id=v_customer_id
         and c.is_demo=true and c.demo_population_batch_id=v_batch
     ) then
    raise exception 'demo_checkout_modified_or_reused_real_customer';
  end if;

  select m.id into v_movement_id
  from public.stock_movements m
  where m.organization_id=v_org and m.source_type='web_order'
    and m.source_id=v_order_id and m.is_demo=true
    and m.demo_population_batch_id=v_batch
  limit 1;
  if v_movement_id is null then raise exception 'demo_checkout_sale_ledger_lineage_missing'; end if;

  if not exists (
    select 1 from private.demo_population_ledger_refs r
    where r.batch_id=v_batch and r.source_table='stock_movements'
      and r.source_record_id=v_movement_id
  ) then raise exception 'demo_checkout_immutable_ledger_reference_missing'; end if;

  if not exists (
    select 1 from public.demo_population_batches b
    where b.id=v_batch and v_order_id=any(b.order_ids)
      and v_customer_id=any(b.customer_ids)
      and v_movement_id=any(b.stock_movement_ids)
  ) then raise exception 'demo_checkout_batch_registry_not_updated'; end if;

  -- The standard public checkout must still reject Populate products.
  begin
    perform public.pos_create_web_order(jsonb_build_object(
      'organization_id',v_org,'store_id',v_store,
      'idempotency_key','standard-block-demo-checkout-20261213',
      'tracking_token',repeat('b',48),
      'customer_name','Must not persist','customer_phone','0550000001',
      'wilaya',v_wilaya,'commune','Aïn El Turk',
      'address_line','Adresse temporaire','fulfillment_mode','home_delivery',
      'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1))
    ));
    raise exception 'standard_checkout_accepted_demo_product';
  exception when insufficient_privilege then
    null;
  end;

  perform public.pos_set_demo_checkout_enabled(v_org,false);
  begin
    perform public.pos_create_demo_web_order(jsonb_build_object(
      'organization_id',v_org,'store_id',v_store,'demo_batch_id',v_batch,
      'idempotency_key','checkout-disabled-test-20261213',
      'tracking_token',repeat('c',48),
      'customer_name','Must not persist','customer_phone','0550000002',
      'wilaya',v_wilaya,'commune','Aïn El Turk',
      'address_line','Adresse temporaire','fulfillment_mode','home_delivery',
      'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1))
    ));
    raise exception 'disabled_demo_checkout_accepted_order';
  exception when insufficient_privilege then
    null;
  end;

  v_cleanup := public.pos_cleanup_demo_population(jsonb_build_object(
    'organization_id',v_org,'batch_id',v_batch,
    'idempotency_key','cleanup-demo-checkout-test-20261213'
  ));

  if v_cleanup->>'status'<>'cleaned'
    or coalesce((v_cleanup->>'deleted_orders')::int,0)<9
    or coalesce((v_cleanup->>'deleted_customers')::int,0)<7
    or coalesce((v_cleanup->>'archived_products')::int,0)<>12 then
    raise exception 'demo_checkout_cleanup_did_not_converge: %',v_cleanup;
  end if;
  if exists(select 1 from public.web_orders where organization_id=v_org and id=v_order_id)
    or exists(select 1 from public.customers where organization_id=v_org and id=v_customer_id) then
    raise exception 'demo_checkout_cleanup_left_ephemeral_rows';
  end if;
  if not exists(select 1 from public.stock_movements where organization_id=v_org and id=v_movement_id)
    or not exists(select 1 from public.stock_movements where organization_id=v_org
      and source_type='demo_populate_cleanup' and source_id=v_batch) then
    raise exception 'demo_checkout_cleanup_did_not_preserve_and_compensate_ledger';
  end if;
  if not exists(select 1 from private.demo_population_ledger_refs
      where batch_id=v_batch and source_table='stock_movements'
        and source_record_id=v_movement_id)
    or not exists(select 1 from public.demo_population_batches
      where id=v_batch and status='cleaned') then
    raise exception 'demo_checkout_cleanup_ledger_or_batch_status_invalid';
  end if;
end
$test$;
rollback;
