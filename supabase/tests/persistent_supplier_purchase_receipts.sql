-- Rollback-only integration test for durable supplier/purchase/receipt RPCs.
-- Run with a database role allowed to SET request.jwt.claims; all business writes are rolled back.
begin;

do $test$
declare
  v_org uuid;
  v_uid text;
  v_store uuid;
  v_warehouse uuid;
  v_product uuid;
  v_supplier jsonb;
  v_supplier_replay jsonb;
  v_supplier_update jsonb;
  v_supplier_update_replay jsonb;
  v_supplier_reactivate jsonb;
  v_supplier_update_request jsonb;
  v_supplier_id uuid;
  v_supplier_updated_at timestamptz;
  v_random_uid uuid := gen_random_uuid();
  v_key_supplier_update text := gen_random_uuid()::text;
  v_key_supplier_reactivate text := gen_random_uuid()::text;
  v_key_supplier_stale text := gen_random_uuid()::text;
  v_po jsonb;
  v_po_replay jsonb;
  v_line uuid;
  v_receipt_one jsonb;
  v_receipt_replay jsonb;
  v_receipt_two jsonb;
  v_key_supplier text := 'test-supplier-'||gen_random_uuid()::text;
  v_key_po text := 'test-purchase-'||gen_random_uuid()::text;
  v_key_receipt_one text := 'test-receipt-one-'||gen_random_uuid()::text;
  v_key_receipt_two text := 'test-receipt-two-'||gen_random_uuid()::text;
  v_before numeric := 0;
  v_after numeric := 0;
begin
  if has_function_privilege('anon','public.pos_create_supplier(jsonb)','EXECUTE')
     or has_function_privilege('anon','public.pos_update_supplier(jsonb)','EXECUTE')
     or has_function_privilege('anon','public.pos_create_purchase_order(jsonb)','EXECUTE')
     or has_function_privilege('anon','public.pos_receive_purchase_order(jsonb)','EXECUTE') then
    raise exception 'anonymous role must not execute purchasing RPCs';
  end if;
  if not has_function_privilege('authenticated','public.pos_create_supplier(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_update_supplier(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_create_purchase_order(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_receive_purchase_order(jsonb)','EXECUTE') then
    raise exception 'authenticated role is missing purchasing RPC execute grants';
  end if;

  select m.organization_id,m.firebase_uid,s.id,w.id,p.id
  into v_org,v_uid,v_store,v_warehouse,v_product
  from public.organization_members m
  join auth.users u on u.id::text=m.firebase_uid
  join public.stores s on s.organization_id=m.organization_id
    and s.status='active' and s.deleted_at is null
  join public.warehouses w on w.organization_id=m.organization_id
    and w.store_id=s.id and w.status='active'
  join public.products p on p.organization_id=m.organization_id
    and p.is_active and p.deleted_at is null
  where m.is_active and m.status='active'
    and m.role in ('owner','admin','manager')
    and not exists (
      select 1 from public.stock_counts c
      where c.organization_id=m.organization_id
        and c.warehouse_id=w.id and c.status='in_progress'
    )
  order by m.created_at,s.created_at,p.created_at
  limit 1;
  if v_org is null then
    raise exception 'no active manager/admin/store/warehouse/product fixture available';
  end if;

  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',v_uid,'role','authenticated')::text,true);

  select coalesce(
    (select b.quantity_on_hand from public.stock_balances b
     where b.organization_id=v_org and b.warehouse_id=v_warehouse
       and b.product_id=v_product and b.variant_id is null),
    (select coalesce(sum(sm.quantity_delta),0) from public.stock_movements sm
     where sm.organization_id=v_org and sm.warehouse_id=v_warehouse
       and sm.product_id=v_product and sm.variant_id is null),
    0
  ) into v_before;

  v_supplier := public.pos_create_supplier(jsonb_build_object(
    'organization_id',v_org,'idempotency_key',v_key_supplier,
    'name','TEST fournisseur transactionnel','contact_name','Contact QA',
    'phone','0555000000','email','qa@example.invalid','wilaya','Oran','tax_number','TEST-NIF'
  ));
  v_supplier_replay := public.pos_create_supplier(jsonb_build_object(
    'organization_id',v_org,'idempotency_key',v_key_supplier,
    'name','TEST fournisseur transactionnel','contact_name','Contact QA',
    'phone','0555000000','email','qa@example.invalid','wilaya','Oran','tax_number','TEST-NIF'
  ));
  if v_supplier->>'supplier_id' is distinct from v_supplier_replay->>'supplier_id'
     or v_supplier_replay->>'replayed'<>'true' then
    raise exception 'supplier idempotency test failed';
  end if;

  v_supplier_id := (v_supplier->>'supplier_id')::uuid;
  select updated_at into v_supplier_updated_at
  from public.suppliers where organization_id=v_org and id=v_supplier_id;
  v_supplier_update_request := jsonb_build_object(
    'organization_id',v_org,'supplier_id',v_supplier_id,
    'idempotency_key',v_key_supplier_update,
    'expected_updated_at',v_supplier_updated_at,
    'name','TEST fournisseur modifié','contact_name','Contact modifié',
    'phone','0555000001','email','qa-updated@example.invalid',
    'wilaya','Alger','tax_number','TEST-NIF-2','is_active',false
  );
  v_supplier_update := public.pos_update_supplier(v_supplier_update_request);
  v_supplier_update_replay := public.pos_update_supplier(v_supplier_update_request);
  if v_supplier_update->>'name'<>'TEST fournisseur modifié'
     or v_supplier_update->>'is_active'<>'false'
     or v_supplier_update_replay->>'replayed'<>'true'
     or v_supplier_update_replay->>'supplier_id'<>v_supplier_id::text then
    raise exception 'supplier update/deactivation idempotency test failed';
  end if;
  begin
    perform public.pos_update_supplier(v_supplier_update_request || jsonb_build_object('name','Payload conflict'));
    raise exception 'supplier update idempotency conflict not rejected';
  exception when unique_violation then null;
  end;

  begin
    perform public.pos_update_supplier(jsonb_build_object(
      'organization_id',v_org,'supplier_id',v_supplier_id,
      'idempotency_key',v_key_supplier_stale,
      'expected_updated_at',((v_supplier_update->>'updated_at')::timestamptz+interval '1 second'),
      'name','TEST fournisseur obsolète','contact_name','Contact modifié',
      'phone','0555000001','email','qa-updated@example.invalid',
      'wilaya','Alger','tax_number','TEST-NIF-2','is_active',false
    ));
    raise exception 'supplier stale version was not rejected';
  exception when serialization_failure then null;
  end;

  begin
    perform public.pos_create_purchase_order(jsonb_build_object(
      'organization_id',v_org,'store_id',v_store,'warehouse_id',v_warehouse,
      'supplier_id',v_supplier_id,'product_id',v_product,
      'quantity',2,'unit_cost_minor',1000,'note','Inactive supplier must be rejected',
      'idempotency_key',v_key_po
    ));
    raise exception 'inactive supplier was accepted for a new purchase order';
  exception when no_data_found then null;
  end;

  select updated_at into v_supplier_updated_at
  from public.suppliers where organization_id=v_org and id=v_supplier_id;
  v_supplier_reactivate := public.pos_update_supplier(jsonb_build_object(
    'organization_id',v_org,'supplier_id',v_supplier_id,
    'idempotency_key',v_key_supplier_reactivate,
    'expected_updated_at',v_supplier_updated_at,
    'name','TEST fournisseur modifié','contact_name','Contact modifié',
    'phone','0555000001','email','qa-updated@example.invalid',
    'wilaya','Alger','tax_number','TEST-NIF-2','is_active',true
  ));
  if v_supplier_reactivate->>'is_active'<>'true' then
    raise exception 'supplier reactivation failed';
  end if;
  if (select count(*) from public.audit_logs
      where organization_id=v_org and entity_id=v_supplier_id
        and action in ('supplier.updated','supplier.deactivated'))<2 then
    raise exception 'supplier update/deactivation audit entries missing';
  end if;

  v_po := public.pos_create_purchase_order(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'warehouse_id',v_warehouse,
    'supplier_id',v_supplier->>'supplier_id','product_id',v_product,
    'quantity',2,'unit_cost_minor',1000,'note','Rollback-only transactional test',
    'idempotency_key',v_key_po
  ));
  v_po_replay := public.pos_create_purchase_order(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'warehouse_id',v_warehouse,
    'supplier_id',v_supplier->>'supplier_id','product_id',v_product,
    'quantity',2,'unit_cost_minor',1000,'note','Rollback-only transactional test',
    'idempotency_key',v_key_po
  ));
  if v_po->>'purchase_order_id' is distinct from v_po_replay->>'purchase_order_id'
     or v_po_replay->>'replayed'<>'true' then
    raise exception 'purchase order idempotency test failed';
  end if;
  v_line := (v_po->'line'->>'id')::uuid;

  v_receipt_one := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
    'idempotency_key',v_key_receipt_one,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',0.5))
  ));
  v_receipt_replay := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
    'idempotency_key',v_key_receipt_one,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',0.5))
  ));
  if v_receipt_one->>'status'<>'partially_received'
     or v_receipt_replay->>'replayed'<>'true' then
    raise exception 'partial receipt/idempotency test failed';
  end if;

  v_receipt_two := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
    'idempotency_key',v_key_receipt_two,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',1.5))
  ));
  if v_receipt_two->>'status'<>'received' then
    raise exception 'final receipt status test failed';
  end if;

  select b.quantity_on_hand into v_after
  from public.stock_balances b
  where b.organization_id=v_org and b.warehouse_id=v_warehouse
    and b.product_id=v_product and b.variant_id is null;
  if coalesce(v_after,0)-v_before<>2 then
    raise exception 'stock balance delta mismatch: before %, after %',v_before,v_after;
  end if;
  if (select coalesce(sum(rl.quantity_received),0)
      from public.goods_receipt_lines rl
      where rl.organization_id=v_org and rl.purchase_order_line_id=v_line)<>2 then
    raise exception 'goods receipt line quantity mismatch';
  end if;
  if (select count(*) from public.stock_movements sm
      where sm.organization_id=v_org and sm.source_type='purchase_order'
        and sm.source_id=(v_po->>'purchase_order_id')::uuid)<>2 then
    raise exception 'expected exactly two receipt ledger entries';
  end if;
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',v_random_uid::text,'role','authenticated')::text,true);
  begin
    perform public.pos_update_supplier(jsonb_build_object(
      'organization_id',v_org,'supplier_id',v_supplier_id,
      'idempotency_key',gen_random_uuid()::text,
      'expected_updated_at',v_supplier_reactivate->>'updated_at',
      'name','Intrusion','contact_name','Intrusion',
      'phone','0555000002','email','intrusion@example.invalid',
      'wilaya','Oran','is_active',true
    ));
    raise exception 'unauthorized supplier update was not rejected';
  exception when insufficient_privilege then null;
  end;
  if has_table_privilege('authenticated','public.suppliers','UPDATE')
     or has_table_privilege('authenticated','public.suppliers','INSERT')
     or has_table_privilege('authenticated','public.suppliers','DELETE') then
    raise exception 'direct supplier table mutations must remain revoked';
  end if;
  raise notice 'PASS: supplier create/update/deactivate/reactivate, idempotency, stale-version guard, PO receipt, stock projection and ledger';
end;
$test$;

rollback;
