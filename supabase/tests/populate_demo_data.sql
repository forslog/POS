-- Transactional Populate integration test. Run against a disposable/staging organization.
-- The entire fixture is rolled back; no persistent demo rows are left behind.
begin;
do $test$
declare
  v_org uuid;
  v_store uuid;
  v_uid text;
  v_slug text;
  v_storefront jsonb;
  v_public_products integer;
  v_active_qty numeric;
  v_purchased_qty numeric;
  v_result jsonb;
  v_replay jsonb;
  v_cleanup jsonb;
  v_batch uuid;
  v_products integer;
  v_orders integer;
  v_active integer;
  v_delivered integer;
  v_invalid_fulfillment integer;
  v_stock_rows integer;
  v_ledger_rows integer;
begin
  select o.id,s.id,m.firebase_uid,o.slug
    into v_org,v_store,v_uid,v_slug
  from public.organizations o
  join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
  join public.warehouses w on w.organization_id=o.id and w.store_id=s.id and w.status='active'
  join public.organization_members m on m.organization_id=o.id and m.is_active=true and m.status='active'
    and m.role in ('owner','admin')
  where o.status='active' and o.deleted_at is null
    and not exists (
      select 1 from public.stock_counts c
      where c.organization_id=o.id and c.warehouse_id=w.id and c.status='in_progress'
    )
  order by o.created_at
  limit 1;

  if v_org is null then
    raise exception 'populate_test_requires_active_org_store_warehouse_and_admin_without_open_stock_count';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_uid,'role','authenticated')::text,true);

  v_result := public.pos_populate_demo_data(jsonb_build_object(
    'organization_id',v_org,
    'store_id',v_store,
    'preset','small',
    'idempotency_key','populate-sql-test-20261213'
  ));
  v_batch := (v_result->>'batch_id')::uuid;
  v_replay := public.pos_populate_demo_data(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'preset','small',
    'idempotency_key','populate-sql-test-20261213'
  ));
  if v_replay->>'batch_id'<>v_batch::text or v_replay->>'replayed'<>'true' then
    raise exception 'populate_idempotency_replay_invalid: %',v_replay;
  end if;

  if coalesce((v_result#>>'{counts,products}')::int,0)<>12
    or coalesce((v_result#>>'{counts,orders}')::int,0)<>8
    or coalesce((v_result#>>'{counts,customers}')::int,0)<>6
    or v_result->>'transactional'<>'true' then
    raise exception 'populate_result_counts_invalid: %',v_result;
  end if;

  select count(*) into v_products from public.products
  where organization_id=v_org and metadata->>'demo_population_batch_id'=v_batch::text
    and is_demo=true and is_active=true and is_public=true and deleted_at is null;
  select count(*) into v_orders from public.web_orders
  where organization_id=v_org and idempotency_key like 'populate:'||v_batch::text||':order:%';
  select count(*) into v_active from public.web_orders
  where organization_id=v_org and idempotency_key like 'populate:'||v_batch::text||':order:%'
    and status in ('placed','accepted','preparing','ready_for_dispatch');
  select count(*) into v_delivered from public.web_orders
  where organization_id=v_org and idempotency_key like 'populate:'||v_batch::text||':order:%'
    and status='completed' and delivery_status='delivered';
  select count(*) into v_invalid_fulfillment from public.web_orders
  where organization_id=v_org and idempotency_key like 'populate:'||v_batch::text||':order:%'
    and fulfillment_mode<>'home_delivery';
  select count(*) into v_stock_rows from public.stock_balances b
  where b.organization_id=v_org and b.product_id=any(
    select p.id from public.products p where p.organization_id=v_org and p.metadata->>'demo_population_batch_id'=v_batch::text
  );
  select count(*) into v_ledger_rows from public.stock_movements m
  where m.organization_id=v_org and m.source_id=v_batch and m.source_type='demo_populate';

  if v_products<>12 or v_orders<>8 or v_active<>6 or v_delivered<>2
    or v_stock_rows<>12 or v_ledger_rows<12 or v_invalid_fulfillment<>0 then
    raise exception 'populate_persisted_fixture_invalid products=% orders=% active=% delivered=% stock=% ledger=%',
      v_products,v_orders,v_active,v_delivered,v_stock_rows,v_ledger_rows;
  end if;

  if exists(
    select 1 from public.stock_balances b
    where b.organization_id=v_org and b.product_id=any(
      select p.id from public.products p where p.organization_id=v_org and p.metadata->>'demo_population_batch_id'=v_batch::text
    )
    and (b.quantity_on_hand<0 or b.quantity_reserved<0 or b.quantity_available<0
      or b.quantity_on_hand<>coalesce((
        select sum(m.quantity_delta) from public.stock_movements m
        where m.organization_id=b.organization_id and m.warehouse_id=b.warehouse_id and m.product_id=b.product_id
      ),0)
      or b.quantity_reserved<>coalesce((
        select sum(l.quantity) from public.web_order_lines l
        join public.web_orders o on o.organization_id=l.organization_id and o.id=l.order_id
        where l.organization_id=b.organization_id and l.product_id=b.product_id
          and o.id=any(select unnest((select order_ids from public.demo_population_batches where id=v_batch)))
          and o.status in ('placed','accepted','preparing','ready_for_dispatch')
          and o.delivery_status not in ('delivered','returned_to_store')
      ),0))
  ) then
    raise exception 'populate_stock_ledger_or_reservation_mismatch';
  end if;

  update public.organizations set public_storefront_enabled=true where id=v_org;
  v_storefront := public.pos_get_public_storefront(v_slug);
  select jsonb_array_length(coalesce(v_storefront->'products','[]'::jsonb)) into v_public_products;
  select coalesce(sum((item->>'active_order_qty')::numeric),0),
         coalesce(sum((item->>'purchased_qty')::numeric),0)
    into v_active_qty,v_purchased_qty
  from jsonb_array_elements(coalesce(v_storefront->'products','[]'::jsonb)) item;
  if v_public_products<>12 or v_active_qty<=0 or v_purchased_qty<=0 then
    raise exception 'populate_storefront_metrics_invalid products=% active=% purchased=%',
      v_public_products,v_active_qty,v_purchased_qty;
  end if;

  -- A user without an organization membership must not be able to populate.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid()::text,'role','authenticated')::text,true);
  begin
    perform public.pos_populate_demo_data(jsonb_build_object(
      'organization_id',v_org,'store_id',v_store,'preset','small',
      'idempotency_key','populate-unauthorized-test-20261213'
    ));
    raise exception 'populate_unauthorized_call_was_accepted';
  exception when insufficient_privilege then
    null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_uid,'role','authenticated')::text,true);

  if has_function_privilege('anon','public.pos_populate_demo_data(jsonb)','EXECUTE')
    or has_function_privilege('anon','public.pos_cleanup_demo_population(jsonb)','EXECUTE')
    or has_function_privilege('anon','public.pos_list_demo_populations(uuid)','EXECUTE') then
    raise exception 'populate_anon_execute_grant_detected';
  end if;

  v_cleanup := public.pos_cleanup_demo_population(jsonb_build_object(
    'organization_id',v_org,
    'batch_id',v_batch,
    'idempotency_key','populate-cleanup-sql-test-20261213'
  ));
  if (v_cleanup->>'archived_products')::int<>12
    or (v_cleanup->>'deleted_customers')::int<>6
    or (v_cleanup->>'deleted_orders')::int<>8
    or v_cleanup->>'status'<>'cleaned'
    or v_cleanup->>'ledger_preserved'<>'true' then
    raise exception 'populate_cleanup_result_invalid: %',v_cleanup;
  end if;

  if exists(select 1 from public.products where organization_id=v_org
      and metadata->>'demo_population_batch_id'=v_batch::text
      and (is_active or is_public or deleted_at is null)) then
    raise exception 'populate_cleanup_left_visible_products';
  end if;
  if exists(select 1 from public.web_orders where organization_id=v_org
      and idempotency_key like 'populate:'||v_batch::text||':order:%') then
    raise exception 'populate_cleanup_left_demo_orders';
  end if;
  if not exists(select 1 from public.stock_movements where organization_id=v_org
      and source_id=v_batch and source_type='demo_populate') then
    raise exception 'populate_cleanup_removed_append_only_ledger';
  end if;
end
$test$;
rollback;
