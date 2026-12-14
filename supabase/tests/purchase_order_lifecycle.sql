-- Rollback-only lifecycle coverage for purchase-order edit and cancellation.
begin;

do $test$
declare
  v_org uuid;
  v_uid text;
  v_store uuid;
  v_warehouse uuid;
  v_product uuid;
  v_supplier jsonb;
  v_supplier_deactivate jsonb;
  v_supplier_reactivate jsonb;
  v_po jsonb;
  v_po_update jsonb;
  v_po_update_replay jsonb;
  v_cancel_po jsonb;
  v_cancel_receipt jsonb;
  v_cancel_result jsonb;
  v_cancel_replay jsonb;
  v_update_request jsonb;
  v_cancel_request jsonb;
  v_line uuid;
  v_cancel_line uuid;
  v_updated_at timestamptz;
  v_supplier_updated_at timestamptz;
  v_before numeric:=0;
  v_after numeric:=0;
  v_random_uid uuid:=gen_random_uuid();
  v_supplier_key text:=gen_random_uuid()::text;
  v_supplier_deactivate_key text:=gen_random_uuid()::text;
  v_supplier_reactivate_key text:=gen_random_uuid()::text;
  v_po_key text:=gen_random_uuid()::text;
  v_update_key text:=gen_random_uuid()::text;
  v_receipt_one_key text:=gen_random_uuid()::text;
  v_receipt_two_key text:=gen_random_uuid()::text;
  v_cancel_po_key text:=gen_random_uuid()::text;
  v_cancel_receipt_key text:=gen_random_uuid()::text;
  v_cancel_key text:=gen_random_uuid()::text;
begin
  if has_function_privilege('anon','public.pos_update_purchase_order(jsonb)','EXECUTE')
     or has_function_privilege('anon','public.pos_cancel_purchase_order(jsonb)','EXECUTE') then
    raise exception 'anon_must_not_execute_purchase_order_lifecycle_rpcs';
  end if;
  if not has_function_privilege('authenticated','public.pos_update_purchase_order(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_cancel_purchase_order(jsonb)','EXECUTE') then
    raise exception 'authenticated_purchase_order_lifecycle_rpc_grants_missing';
  end if;
  if has_table_privilege('authenticated','public.purchase_orders','UPDATE')
     or has_table_privilege('authenticated','public.purchase_orders','INSERT')
     or has_table_privilege('authenticated','public.purchase_orders','DELETE')
     or has_table_privilege('authenticated','public.purchase_order_lines','UPDATE') then
    raise exception 'direct_purchase_order_mutations_must_remain_revoked';
  end if;

  select m.organization_id,m.firebase_uid,s.id,w.id,p.id
  into v_org,v_uid,v_store,v_warehouse,v_product
  from public.organization_members m
  join auth.users u on u.id::text=m.firebase_uid
  join public.stores s on s.organization_id=m.organization_id and s.status='active' and s.deleted_at is null
  join public.warehouses w on w.organization_id=m.organization_id and w.store_id=s.id and w.status='active'
  join public.products p on p.organization_id=m.organization_id and p.is_active and p.deleted_at is null
  where m.is_active and m.status='active' and m.role in ('owner','admin','manager')
    and not exists(select 1 from public.stock_counts c where c.organization_id=m.organization_id and c.warehouse_id=w.id and c.status='in_progress')
  order by m.created_at,s.created_at,p.created_at limit 1;
  if v_org is null then raise exception 'purchase_order_lifecycle_fixture_missing'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_uid,'role','authenticated')::text,true);

  select coalesce(
    (select b.quantity_on_hand from public.stock_balances b
      where b.organization_id=v_org and b.warehouse_id=v_warehouse
        and b.product_id=v_product and b.variant_id is null limit 1),
    (select coalesce(sum(sm.quantity_delta),0) from public.stock_movements sm
      where sm.organization_id=v_org and sm.warehouse_id=v_warehouse
        and sm.product_id=v_product and sm.variant_id is null)
  ) into v_before;


  v_supplier:=public.pos_create_supplier(jsonb_build_object(
    'organization_id',v_org,'idempotency_key',v_supplier_key,
    'name','TEST fournisseur PO lifecycle','contact_name','Contact PO',
    'phone','0555000100','email','po-lifecycle@example.invalid','wilaya','Oran'
  ));

  v_po:=public.pos_create_purchase_order(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'warehouse_id',v_warehouse,
    'supplier_id',v_supplier->>'supplier_id','product_id',v_product,
    'quantity',2,'unit_cost_minor',1000,'note','Avant modification',
    'idempotency_key',v_po_key
  ));
  v_line:=(v_po->'line'->>'id')::uuid;
  select updated_at into v_supplier_updated_at from public.suppliers where organization_id=v_org and id=(v_supplier->>'supplier_id')::uuid;
  v_supplier_deactivate:=public.pos_update_supplier(jsonb_build_object(
    'organization_id',v_org,'supplier_id',v_supplier->>'supplier_id',
    'idempotency_key',v_supplier_deactivate_key,'expected_updated_at',v_supplier_updated_at,
    'name','TEST fournisseur PO lifecycle','contact_name','Contact PO',
    'phone','0555000100','email','po-lifecycle@example.invalid','wilaya','Oran','is_active',false
  ));
  select updated_at into v_updated_at from public.purchase_orders where organization_id=v_org and id=(v_po->>'purchase_order_id')::uuid;
  v_update_request:=jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
    'supplier_id',v_supplier->>'supplier_id','expected_updated_at',v_updated_at,
    'notes','Bon modifié avant réception','idempotency_key',v_update_key,
    'lines',jsonb_build_array(jsonb_build_object(
      'purchase_order_line_id',v_line,'quantity',3,'unit_cost_minor',1100
    ))
  );
  v_po_update:=public.pos_update_purchase_order(v_update_request);
  v_po_update_replay:=public.pos_update_purchase_order(v_update_request);
  if v_po_update->>'status'<>'ordered'
     or (v_po_update->>'subtotal_minor')::bigint<>3300
     or v_po_update->>'notes'<>'Bon modifié avant réception'
     or v_po_update_replay->>'replayed'<>'true' then
    raise exception 'purchase_order_update_or_idempotency_failed: %',v_po_update;
  end if;
  begin
    perform public.pos_update_purchase_order(v_update_request||jsonb_build_object('notes','Autre contenu'));
    raise exception 'purchase_order_update_idempotency_conflict_not_rejected';
  exception when unique_violation then null;
  end;

  select updated_at into v_supplier_updated_at from public.suppliers where organization_id=v_org and id=(v_supplier->>'supplier_id')::uuid;
  v_supplier_reactivate:=public.pos_update_supplier(jsonb_build_object(
    'organization_id',v_org,'supplier_id',v_supplier->>'supplier_id',
    'idempotency_key',v_supplier_reactivate_key,'expected_updated_at',v_supplier_updated_at,
    'name','TEST fournisseur PO lifecycle','contact_name','Contact PO',
    'phone','0555000100','email','po-lifecycle@example.invalid','wilaya','Oran','is_active',true
  ));
  begin
    perform public.pos_update_purchase_order(jsonb_build_object(
      'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
      'supplier_id',v_supplier->>'supplier_id',
      'expected_updated_at',((v_po_update->>'updated_at')::timestamptz+interval '1 second'),
      'notes','Version obsolète','idempotency_key',gen_random_uuid()::text,
      'lines',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',3,'unit_cost_minor',1100))
    ));
    raise exception 'purchase_order_stale_version_not_rejected';
  exception when serialization_failure then null;
  end;

  perform public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
    'idempotency_key',v_receipt_one_key,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',1))
  ));
  select updated_at into v_updated_at from public.purchase_orders where organization_id=v_org and id=(v_po->>'purchase_order_id')::uuid;
  begin
    perform public.pos_update_purchase_order(jsonb_build_object(
      'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
      'supplier_id',v_supplier->>'supplier_id','expected_updated_at',v_updated_at,
      'notes','Modification après réception','idempotency_key',gen_random_uuid()::text,
      'lines',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',3,'unit_cost_minor',1100))
    ));
    raise exception 'purchase_order_edit_after_receipt_not_rejected';
  exception when check_violation then null;
  end;
  v_po_update:=public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
    'idempotency_key',v_receipt_two_key,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',2))
  ));
  if v_po_update->>'status'<>'received' then raise exception 'purchase_order_final_receipt_failed'; end if;

  v_cancel_po:=public.pos_create_purchase_order(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'warehouse_id',v_warehouse,
    'supplier_id',v_supplier->>'supplier_id','product_id',v_product,
    'quantity',3,'unit_cost_minor',500,'note','Bon à annuler après réception partielle',
    'idempotency_key',v_cancel_po_key
  ));
  v_cancel_line:=(v_cancel_po->'line'->>'id')::uuid;
  v_cancel_receipt:=public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_cancel_po->>'purchase_order_id',
    'idempotency_key',v_cancel_receipt_key,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_cancel_line,'quantity',1))
  ));
  if v_cancel_receipt->>'status'<>'partially_received' then raise exception 'partial_receipt_before_cancel_failed'; end if;
  select updated_at into v_updated_at from public.purchase_orders where organization_id=v_org and id=(v_cancel_po->>'purchase_order_id')::uuid;
  v_cancel_request:=jsonb_build_object(
    'organization_id',v_org,'purchase_order_id',v_cancel_po->>'purchase_order_id',
    'expected_updated_at',v_updated_at,'reason','Fournisseur incapable de livrer le reliquat.',
    'idempotency_key',v_cancel_key
  );
  v_cancel_result:=public.pos_cancel_purchase_order(v_cancel_request);
  v_cancel_replay:=public.pos_cancel_purchase_order(v_cancel_request);
  if v_cancel_result->>'status'<>'cancelled'
     or v_cancel_result->>'cancellation_reason'<>'Fournisseur incapable de livrer le reliquat.'
     or v_cancel_replay->>'replayed'<>'true' then
    raise exception 'purchase_order_cancellation_or_replay_failed: %',v_cancel_result;
  end if;
  begin
    perform public.pos_cancel_purchase_order(v_cancel_request||jsonb_build_object('reason','Conflit de contenu'));
    raise exception 'purchase_order_cancel_idempotency_conflict_not_rejected';
  exception when unique_violation then null;
  end;
  begin
    perform public.pos_receive_purchase_order(jsonb_build_object(
      'organization_id',v_org,'purchase_order_id',v_cancel_po->>'purchase_order_id',
      'idempotency_key',gen_random_uuid()::text,
      'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_cancel_line,'quantity',2))
    ));
    raise exception 'cancelled_purchase_order_received_again';
  exception when check_violation then null;
  end;
  if (select quantity_received from public.purchase_order_lines where organization_id=v_org and id=v_cancel_line)<>1
     or (select quantity_ordered from public.purchase_order_lines where organization_id=v_org and id=v_cancel_line)<>3
     or (select status from public.purchase_orders where organization_id=v_org and id=(v_cancel_po->>'purchase_order_id')::uuid)<>'cancelled'
     or (select cancellation_reason from public.purchase_orders where organization_id=v_org and id=(v_cancel_po->>'purchase_order_id')::uuid) is null then
    raise exception 'cancelled_partial_purchase_order_history_not_preserved';
  end if;

  select coalesce(b.quantity_on_hand,0) into v_after
  from public.stock_balances b
  where b.organization_id=v_org and b.warehouse_id=v_warehouse and b.product_id=v_product and b.variant_id is null;
  v_after:=coalesce(v_after,0);
  if v_after-v_before<>4 then
    raise exception 'purchase_order_cancel_changed_stock_or_receipt_delta_wrong: before %, after %',v_before,v_after;
  end if;
  if (select count(*) from public.stock_movements sm where sm.organization_id=v_org
      and sm.source_type='purchase_order' and sm.source_id=(v_po->>'purchase_order_id')::uuid)<>2
     or (select count(*) from public.stock_movements sm where sm.organization_id=v_org
      and sm.source_type='purchase_order' and sm.source_id=(v_cancel_po->>'purchase_order_id')::uuid)<>1 then
    raise exception 'purchase_order_receipt_ledger_entries_mismatch';
  end if;
  if (select count(*) from public.audit_logs where organization_id=v_org
      and entity_id in ((v_po->>'purchase_order_id')::uuid,(v_cancel_po->>'purchase_order_id')::uuid)
      and action in ('purchase_order.updated','purchase_order.cancelled'))<2 then
    raise exception 'purchase_order_lifecycle_audit_missing';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_random_uid::text,'role','authenticated')::text,true);
  begin
    perform public.pos_cancel_purchase_order(jsonb_build_object(
      'organization_id',v_org,'purchase_order_id',v_po->>'purchase_order_id',
      'reason','Accès non autorisé','idempotency_key',gen_random_uuid()::text
    ));
    raise exception 'unauthorized_purchase_order_cancel_not_rejected';
  exception when insufficient_privilege then null;
  end;

  raise notice 'PASS: purchase order update, stale guard, immutable-after-receipt, partial cancellation, idempotency, audit and stock ledger invariants';
end;
$test$;

rollback;
