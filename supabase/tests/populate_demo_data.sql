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
  v_second jsonb;
  v_partial jsonb;
  v_retry jsonb;
  v_batch uuid;
  v_cart uuid;
  v_customer uuid;
  v_product uuid;
  v_real_product uuid;
  v_stock_count uuid;
  v_warehouse uuid;
  v_manual_movement uuid;
  v_products integer;
  v_orders integer;
  v_active integer;
  v_delivered integer;
  v_invalid_fulfillment integer;
  v_stock_rows integer;
  v_ledger_rows integer;
  v_suppliers integer;
  v_purchase_orders integer;
  v_goods_receipts integer;
  v_purchase_lines integer;
  v_purchase_movements integer;
  v_preset text;
  v_expected_customers integer;
  v_expected_orders integer;
  v_expected_active integer;
  v_expected_delivered integer;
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
    or coalesce((v_result#>>'{counts,suppliers}')::int,0)<>3
    or coalesce((v_result#>>'{counts,purchase_orders}')::int,0)<>3
    or coalesce((v_result#>>'{counts,goods_receipts}')::int,0)<>3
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

  select cardinality(supplier_ids),cardinality(purchase_order_ids),cardinality(goods_receipt_ids)
    into v_suppliers,v_purchase_orders,v_goods_receipts
  from public.demo_population_batches where id=v_batch;
  select count(*) into v_purchase_lines from public.purchase_order_lines l
  where l.organization_id=v_org and l.purchase_order_id in (select unnest(purchase_order_ids) from public.demo_population_batches where id=v_batch);
  select count(*) into v_purchase_movements from public.stock_movements m
  where m.organization_id=v_org and m.source_type='demo_purchase_receipt'
    and m.source_id in (select unnest(goods_receipt_ids) from public.demo_population_batches where id=v_batch);
  if v_suppliers<>3 or v_purchase_orders<>3 or v_goods_receipts<>3
    or v_purchase_lines<>12 or v_purchase_movements<>12 then
    raise exception 'populate_supplier_purchase_fixture_invalid suppliers=% orders=% receipts=% lines=% movements=%',
      v_suppliers,v_purchase_orders,v_goods_receipts,v_purchase_lines,v_purchase_movements;
  end if;

  -- Every generated entity and dependent row must carry the same explicit lineage.
  if exists(select 1 from public.categories c where c.id in (select unnest(category_ids) from public.demo_population_batches where id=v_batch)
      and (not c.is_demo or c.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.brands b where b.id in (select unnest(brand_ids) from public.demo_population_batches where id=v_batch)
      and (not b.is_demo or b.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.products p where p.id in (select unnest(product_ids) from public.demo_population_batches where id=v_batch)
      and (not p.is_demo or p.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.customers c where c.id in (select unnest(customer_ids) from public.demo_population_batches where id=v_batch)
      and (not c.is_demo or c.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.suppliers s where s.id in (select unnest(supplier_ids) from public.demo_population_batches where id=v_batch)
      and (not s.is_demo or s.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.purchase_orders p where p.id in (select unnest(purchase_order_ids) from public.demo_population_batches where id=v_batch)
      and (not p.is_demo or p.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.goods_receipts g where g.id in (select unnest(goods_receipt_ids) from public.demo_population_batches where id=v_batch)
      and (not g.is_demo or g.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.web_orders o where o.id in (select unnest(order_ids) from public.demo_population_batches where id=v_batch)
      and (not o.is_demo or o.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.web_order_lines l join public.web_orders o on o.id=l.order_id
      where o.id in (select unnest(order_ids) from public.demo_population_batches where id=v_batch)
      and (not l.is_demo or l.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.purchase_order_lines l
      where l.purchase_order_id in (select unnest(purchase_order_ids) from public.demo_population_batches where id=v_batch)
      and (not l.is_demo or l.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.stock_balances s
      where s.id in (select unnest(stock_balance_ids) from public.demo_population_batches where id=v_batch)
      and (not s.is_demo or s.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.stock_movements m
      where ((m.source_type='demo_populate' and m.source_id=v_batch)
         or (m.source_type='demo_purchase_receipt' and m.source_id in (select unnest(goods_receipt_ids) from public.demo_population_batches where id=v_batch)))
      and (not m.is_demo or m.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.web_order_tracking_events e
      where e.order_id in (select unnest(order_ids) from public.demo_population_batches where id=v_batch)
      and (not e.is_demo or e.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.order_status_history h
      where h.order_id in (select unnest(order_ids) from public.demo_population_batches where id=v_batch)
      and (not h.is_demo or h.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.audit_logs a
      where a.entity_type='demo_population_batch' and a.entity_id=v_batch
      and (not a.is_demo or a.demo_population_batch_id is distinct from v_batch))
    or exists(select 1 from public.mutation_receipts m
      where m.entity_type='demo_population_batch' and m.entity_id=v_batch
      and (not m.is_demo or m.demo_population_batch_id is distinct from v_batch)) then
    raise exception 'populate_demo_lineage_incomplete for batch %',v_batch;
  end if;

  if v_products<>12 or v_orders<>8 or v_active<>6 or v_delivered<>2
    or v_stock_rows<>12 or v_ledger_rows<12 or v_invalid_fulfillment<>0 then
    raise exception 'populate_persisted_fixture_invalid products=% orders=% active=% delivered=% stock=% ledger=%',
      v_products,v_orders,v_active,v_delivered,v_stock_rows,v_ledger_rows;
  end if;

  if (select count(*) from private.demo_population_ledger_refs
      where batch_id=v_batch and source_table='stock_movements') <>
     (select count(*) from public.stock_movements m
      where (m.source_type='demo_populate' and m.source_id=v_batch)
         or (m.source_type='demo_purchase_receipt' and m.source_id in (
           select unnest(goods_receipt_ids) from public.demo_population_batches where id=v_batch
         ))) then
    raise exception 'populate_immutable_stock_ledger_lineage_missing';
  end if;
  if (select count(*) from private.demo_population_ledger_refs
      where batch_id=v_batch and source_table='audit_logs') <> 1 then
    raise exception 'populate_immutable_audit_ledger_lineage_missing';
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
  select count(*) into v_public_products
  from jsonb_array_elements(coalesce(v_storefront->'products','[]'::jsonb)) item
  where item->>'id' in (
    select unnest(product_ids)::text from public.demo_population_batches where id=v_batch
  );
  select count(*) into v_active_qty
  from jsonb_array_elements(coalesce(v_storefront->'products','[]'::jsonb)) item
  where item ? 'active_order_qty' or item ? 'purchased_qty';
  if v_public_products<>12 or v_active_qty<>0 then
    raise exception 'populate_storefront_privacy_or_product_visibility_invalid products=% exposed_private_metrics=%',
      v_public_products,v_active_qty;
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

  -- Keep the real public checkout closed to Populate products until a separately
  -- audited demo-checkout flow can stamp and clean every dependent ledger row.
  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='web_order_lines'
      and t.tgname='web_order_lines_guard_public_demo_products'
      and not t.tgisinternal and t.tgenabled in ('O','A')
  ) and not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='web_order_lines'
      and pg_get_triggerdef(t.oid) ilike '%guard_public_web_order_line%'
      and not t.tgisinternal and t.tgenabled in ('O','A')
  ) then
    raise exception 'public_checkout_demo_product_guard_missing_or_disabled';
  end if;
  if position('demo_product_not_orderable' in pg_get_functiondef('private.guard_public_web_order_line()'::regprocedure))=0
    or position('coalesce(v_product_is_demo, true)' in pg_get_functiondef('private.guard_public_web_order_line()'::regprocedure))=0
    or position('app.demo_checkout_batch_id' in pg_get_functiondef('private.guard_public_web_order_line()'::regprocedure))=0 then
    raise exception 'public_checkout_demo_product_guard_logic_regressed';
  end if;
  if position('public_storefront_enabled = true' in pg_get_functiondef('private.guard_public_web_order()'::regprocedure))=0 then
    raise exception 'public_checkout_storefront_enablement_guard_regressed';
  end if;

  -- Regression: an empty stock count may mix Populate and real products.
  -- Cancel it only when the initiating operator owns the cleanup; keep all lines
  -- and real products intact, and compensate a manual adjustment without deleting it.
  select product_ids[1] into v_product
  from public.demo_population_batches where id=v_batch;
  select warehouse_id into v_warehouse
  from public.stock_balances
  where organization_id=v_org and product_id=v_product
    and id in (select unnest(stock_balance_ids) from public.demo_population_batches where id=v_batch)
  limit 1;

  insert into public.stock_movements(
    organization_id,warehouse_id,product_id,movement_type,quantity_delta,currency,
    source_type,source_id,idempotency_key,actor_uid,occurred_at
  ) values(
    v_org,v_warehouse,v_product,'purchase_receipt',5,'DZD','manual_adjustment',v_product,
    'populate-test-manual-adjustment-'||v_batch::text,v_uid,now()
  ) returning id into v_manual_movement;
  update public.stock_balances
  set quantity_on_hand=quantity_on_hand+5,updated_at=now()
  where organization_id=v_org and warehouse_id=v_warehouse and product_id=v_product
    and id in (select unnest(stock_balance_ids) from public.demo_population_batches where id=v_batch);

  insert into public.products(
    organization_id,sku,name,product_type,unit,track_stock,allow_negative_stock,
    is_active,is_public,is_demo,unit_price_minor,cost_price_minor,tax_bps
  ) values(
    v_org,'TEST-REAL-'||upper(substr(replace(v_batch::text,'-',''),1,12)),
    'Produit réel conservé par le test Populate','standard','unit',false,false,
    true,false,false,100,50,1900
  ) returning id into v_real_product;

  insert into public.stock_counts(
    organization_id,warehouse_id,count_number,status,started_by,started_at,
    idempotency_key,payload_hash,snapshot_at
  ) values(
    v_org,v_warehouse,'SC-POP-'||upper(substr(replace(v_batch::text,'-',''),1,12)),
    'in_progress',v_uid,now(),'populate-empty-count-'||v_batch::text,
    md5(v_batch::text),now()
  ) returning id into v_stock_count;

  insert into public.stock_count_lines(
    organization_id,stock_count_id,product_id,expected_quantity,
    product_sku_snapshot,product_name_snapshot,unit_snapshot
  )
  select v_org,v_stock_count,p.id,coalesce(sb.quantity_on_hand,0),p.sku,p.name,p.unit
  from public.products p
  left join public.stock_balances sb on sb.organization_id=p.organization_id
    and sb.product_id=p.id and sb.warehouse_id=v_warehouse and sb.variant_id is null
  where p.organization_id=v_org
    and (p.id in (select unnest(product_ids) from public.demo_population_batches where id=v_batch)
      or p.id=v_real_product);

  v_cleanup := public.pos_cleanup_demo_population(jsonb_build_object(
    'organization_id',v_org,
    'batch_id',v_batch,
    'idempotency_key','populate-cleanup-sql-test-20261213'
  ));
  if coalesce((v_cleanup->>'cancelled_empty_stock_counts')::int,0)<>1 then
    raise exception 'populate_cleanup_did_not_cancel_empty_operator_stock_count: %',v_cleanup;
  end if;
  if (select status from public.stock_counts where id=v_stock_count)<>'cancelled'
    or (select count(*) from public.stock_count_lines where stock_count_id=v_stock_count)<>13
    or not exists(select 1 from public.products where id=v_real_product and is_demo=false and is_active=true)
    or (select cancel_reason from public.stock_counts where id=v_stock_count) not like 'Inventaire vide annulé%'
    or not exists(select 1 from public.stock_movements where id=v_manual_movement
      and source_type='manual_adjustment' and is_demo=false and quantity_delta=5)
    or not exists(select 1 from public.stock_movements where organization_id=v_org
      and product_id=v_product and source_type='demo_populate_cleanup'
      and source_id=v_batch and quantity_delta<0)
    or (select quantity_on_hand from public.stock_balances where organization_id=v_org
      and warehouse_id=v_warehouse and product_id=v_product and id in (
        select unnest(stock_balance_ids) from public.demo_population_batches where id=v_batch
      ))<>0
    or exists(select 1 from public.stock_balances b
      where b.organization_id=v_org
        and b.id in (select unnest(stock_balance_ids) from public.demo_population_batches where id=v_batch)
        and (b.quantity_on_hand<>0 or b.quantity_reserved<>0)) then
    raise exception 'populate_cleanup_empty_count_manual_adjustment_regression_failed';
  end if;
  if (v_cleanup->>'archived_products')::int<>12
    or (v_cleanup->>'deleted_customers')::int<>6
    or (v_cleanup->>'deleted_orders')::int<>8
    or v_cleanup->>'status'<>'cleaned'
    or v_cleanup->>'ledger_preserved'<>'true'
    or coalesce((v_cleanup->>'deactivated_suppliers')::int,0)<>3
    or coalesce((v_cleanup->>'preserved_purchase_orders')::int,0)<>3
    or coalesce((v_cleanup->>'preserved_goods_receipts')::int,0)<>3 then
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
  if exists(select 1 from public.suppliers s
      where s.organization_id=v_org and s.id in (select unnest(supplier_ids) from public.demo_population_batches where id=v_batch) and s.is_active=true)
    or (select count(*) from public.purchase_orders po where po.organization_id=v_org and po.id in (select unnest(purchase_order_ids) from public.demo_population_batches where id=v_batch))<>3
    or (select count(*) from public.goods_receipts gr where gr.organization_id=v_org and gr.id in (select unnest(goods_receipt_ids) from public.demo_population_batches where id=v_batch))<>3 then
    raise exception 'populate_cleanup_supplier_purchase_audit_not_preserved';
  end if;

  -- A cart reference is a real operational use: first cleanup must preserve it,
  -- then converge after that reference is explicitly removed.
  v_second := public.pos_populate_demo_data(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'preset','small',
    'idempotency_key','populate-protected-cart-test-20261213'
  ));
  select customer_ids[1],product_ids[1] into v_customer,v_product
  from public.demo_population_batches where id=(v_second->>'batch_id')::uuid;
  insert into public.carts(organization_id,customer_id,status,currency)
  values(v_org,v_customer,'active','DZD') returning id into v_cart;
  insert into public.cart_lines(organization_id,cart_id,product_id,quantity,unit_price_minor)
  select v_org,v_cart,p.id,1,p.unit_price_minor from public.products p where p.id=v_product;

  v_partial := public.pos_cleanup_demo_population(jsonb_build_object(
    'organization_id',v_org,'batch_id',v_second->>'batch_id',
    'idempotency_key','populate-protected-cart-clean-20261213'
  ));
  if v_partial->>'status'<>'partial'
    or coalesce((v_partial->>'protected_products')::int,0)<1
    or coalesce((v_partial->>'protected_customers')::int,0)<1 then
    raise exception 'populate_cleanup_did_not_protect_cart_references: %',v_partial;
  end if;

  delete from public.cart_lines where organization_id=v_org and cart_id=v_cart;
  delete from public.carts where organization_id=v_org and id=v_cart;
  v_retry := public.pos_cleanup_demo_population(jsonb_build_object(
    'organization_id',v_org,'batch_id',v_second->>'batch_id',
    'idempotency_key','populate-protected-cart-retry-20261213'
  ));
  if v_retry->>'status'<>'cleaned'
    or coalesce((v_retry->>'archived_products')::int,0)<>12 then
    raise exception 'populate_cleanup_retry_did_not_converge: %',v_retry;
  end if;
  -- Exercise the Standard and Complet presets with the same stock/purchase invariants.
  foreach v_preset in array array['standard','large'] loop
    v_expected_customers:=case when v_preset='standard' then 12 else 20 end;
    v_expected_orders:=case when v_preset='standard' then 16 else 24 end;
    v_expected_active:=floor(v_expected_orders*0.75);
    v_expected_delivered:=v_expected_orders-v_expected_active;
    v_result:=public.pos_populate_demo_data(jsonb_build_object(
      'organization_id',v_org,'store_id',v_store,'preset',v_preset,
      'idempotency_key','populate-volume-'||v_preset||'-20261213'
    ));
    v_batch:=(v_result->>'batch_id')::uuid;
    if (v_result#>>'{counts,products}')::int<>24
      or (v_result#>>'{counts,suppliers}')::int<>3
      or (v_result#>>'{counts,purchase_orders}')::int<>3
      or (v_result#>>'{counts,goods_receipts}')::int<>3
      or (v_result#>>'{counts,customers}')::int<>v_expected_customers
      or (v_result#>>'{counts,orders}')::int<>v_expected_orders
      or (v_result#>>'{counts,active_orders}')::int<>v_expected_active
      or (v_result#>>'{counts,delivered_orders}')::int<>v_expected_delivered then
      raise exception 'populate_volume_counts_invalid preset=% result=%',v_preset,v_result;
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
            and o.id in (select unnest(order_ids) from public.demo_population_batches where id=v_batch)
            and o.status in ('placed','accepted','preparing','ready_for_dispatch')
            and o.delivery_status not in ('delivered','returned_to_store')
        ),0))
    ) then
      raise exception 'populate_volume_stock_ledger_mismatch preset=%',v_preset;
    end if;

    v_cleanup:=public.pos_cleanup_demo_population(jsonb_build_object(
      'organization_id',v_org,'batch_id',v_batch,
      'idempotency_key','populate-volume-cleanup-'||v_preset||'-20261213'
    ));
    if v_cleanup->>'status'<>'cleaned'
      or (v_cleanup->>'archived_products')::int<>24
      or (v_cleanup->>'deleted_customers')::int<>v_expected_customers
      or (v_cleanup->>'deleted_orders')::int<>v_expected_orders
      or (v_cleanup->>'deactivated_suppliers')::int<>3
      or (v_cleanup->>'preserved_purchase_orders')::int<>3
      or (v_cleanup->>'preserved_goods_receipts')::int<>3
      or coalesce((v_cleanup->>'cancelled_empty_stock_counts')::int,0)<>0 then
      raise exception 'populate_volume_cleanup_invalid preset=% result=%',v_preset,v_cleanup;
    end if;
  end loop;
end
$test$;
rollback;
