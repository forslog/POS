-- Rollback-only hardening regression for purchase orders and goods receipts.
-- Requires an active owner/admin fixture. Every mutation is rolled back.

begin;

create temporary table receipt_hardening_fixture on commit drop as
select o.id organization_id, m.firebase_uid actor_uid, s.id store_id,
       w.id warehouse_id, p.id product_id, o.currency original_currency,
       null::uuid variant_id
from public.organizations o
join public.organization_members m on m.organization_id=o.id
  and m.is_active and m.status='active' and m.role in ('owner','admin')
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.warehouses w on w.organization_id=o.id and w.store_id=s.id and w.status='active'
join public.products p on p.organization_id=o.id and p.is_active and p.deleted_at is null
where o.status='active' and o.deleted_at is null
order by o.created_at,m.created_at,s.created_at,w.created_at,p.created_at
limit 1;

create temporary table receipt_hardening_state(
  organization_id uuid not null,
  actor_uid text not null,
  store_id uuid not null,
  warehouse_id uuid not null,
  product_id uuid not null,
  variant_id uuid not null,
  supplier_id uuid not null,
  purchase_order_id uuid not null,
  purchase_order_line_id uuid not null,
  first_receipt_id uuid,
  second_receipt_id uuid
) on commit drop;

grant select on receipt_hardening_fixture to authenticated;
grant select,insert,update on receipt_hardening_state to authenticated;

do $$
declare
  f record;
  v_variant uuid;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  if not found then raise exception 'NO_ACTIVE_ADMIN_FIXTURE'; end if;
  insert into public.product_variants(
    organization_id,product_id,sku,name,attributes,unit,is_active
  ) values (
    f.organization_id,f.product_id,
    'AUDIT-VARIANT-'||txid_current()::text,
    'Rollback audit variant','{"audit":true}'::jsonb,'piece',true
  ) returning id into v_variant;
  update pg_temp.receipt_hardening_fixture set variant_id=v_variant;
  update public.organizations set currency='EUR' where id=f.organization_id;
end $$;

set local role authenticated;
do $$
declare
  f record;
  v_supplier jsonb;
  v_supplier_id uuid;
  v_po jsonb;
  v_line_id uuid;
  v_key text := 'receipt-hardening-'||txid_current()::text;
  v_request jsonb;
  v_result jsonb;
  v_replay jsonb;
  v_count integer;
  v_currency text;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);

  v_supplier := public.pos_create_supplier(jsonb_build_object(
    'organization_id',f.organization_id,'idempotency_key',v_key||'-supplier',
    'name','Receipt hardening rollback supplier','contact_name','Audit',
    'phone','0000000000','email','','wilaya','Oran','tax_number',''
  ));
  v_supplier_id := (v_supplier->>'supplier_id')::uuid;

  insert into pg_temp.receipt_hardening_state(
    organization_id,actor_uid,store_id,warehouse_id,product_id,variant_id,
    supplier_id,purchase_order_id,purchase_order_line_id
  ) values (
    f.organization_id,f.actor_uid,f.store_id,f.warehouse_id,f.product_id,f.variant_id,
    v_supplier_id,gen_random_uuid(),gen_random_uuid()
  );

  -- The function must reject an inactive organization before creating a PO.
  v_request := jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,'warehouse_id',f.warehouse_id,
    'supplier_id',v_supplier_id,'product_id',f.product_id,'variant_id',f.variant_id,
    'quantity',5,'unit_cost_minor',1234,'idempotency_key',v_key||'-inactive-po'
  );
  begin
    perform public.pos_create_purchase_order(v_request);
    raise exception 'TEST_DID_NOT_REJECT_INACTIVE_ORG';
  exception when others then
    if sqlerrm <> 'organization_not_active' then raise; end if;
  end;
end $$;
reset role;

update public.organizations o
set status='suspended'
where o.id=(select organization_id from pg_temp.receipt_hardening_fixture);

set local role authenticated;
do $$
declare f record; s record; req jsonb;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  select * into s from pg_temp.receipt_hardening_state;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);
  req:=jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,'warehouse_id',f.warehouse_id,
    'supplier_id',s.supplier_id,'product_id',f.product_id,'variant_id',f.variant_id,
    'quantity',5,'unit_cost_minor',1234,'idempotency_key','inactive-org-po-'||txid_current()::text
  );
  begin
    perform public.pos_create_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_INACTIVE_ORG';
  exception when others then
    if sqlerrm <> 'organization_not_active' then raise; end if;
  end;
end $$;
reset role;

update public.organizations o
set status='active',currency='EUR'
where o.id=(select organization_id from pg_temp.receipt_hardening_fixture);

set local role authenticated;
do $$
declare
  f record;
  s record;
  v_po jsonb;
  v_request jsonb;
  v_receipt_request jsonb;
  v_receipt jsonb;
  v_replay jsonb;
  v_second jsonb;
  v_key text := 'receipt-valid-'||txid_current()::text;
  v_currency text;
  v_variant uuid;
  v_line_id uuid;
  v_receipt_id uuid;
  v_status text;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  select * into s from pg_temp.receipt_hardening_state;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);

  v_request := jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,'warehouse_id',f.warehouse_id,
    'supplier_id',s.supplier_id,'product_id',f.product_id,'variant_id',f.variant_id,
    'quantity',5,'unit_cost_minor',1234,'idempotency_key',v_key||'-po'
  );
  v_po := public.pos_create_purchase_order(v_request);
  if v_po->>'purchase_order_id' is null then raise exception 'PURCHASE_ORDER_NOT_CREATED'; end if;
  v_line_id := (v_po->'line'->>'id')::uuid;
  if (v_po->'line'->>'variant_id')::uuid is distinct from f.variant_id then
    raise exception 'PURCHASE_ORDER_VARIANT_NOT_PRESERVED';
  end if;
  select currency into v_currency from public.purchase_orders
  where organization_id=f.organization_id and id=(v_po->>'purchase_order_id')::uuid;
  if v_currency <> 'EUR' then raise exception 'PURCHASE_ORDER_CURRENCY_MISMATCH:%',v_currency; end if;

  -- Unknown purchase-order line must not be silently ignored.
  v_receipt_request := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_key||'-unknown',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',gen_random_uuid(),'quantity',1))
  );
  begin
    perform public.pos_receive_purchase_order(v_receipt_request);
    raise exception 'TEST_DID_NOT_REJECT_UNKNOWN_LINE';
  exception when others then
    if sqlerrm <> 'goods_receipt_line_not_in_purchase_order' then raise; end if;
  end;

  -- Duplicate line IDs must be rejected instead of selecting an arbitrary first item.
  v_receipt_request := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_key||'-duplicate',
    'items',jsonb_build_array(
      jsonb_build_object('purchase_order_line_id',v_line_id,'quantity',1),
      jsonb_build_object('purchase_order_line_id',v_line_id,'quantity',1)
    )
  );
  begin
    perform public.pos_receive_purchase_order(v_receipt_request);
    raise exception 'TEST_DID_NOT_REJECT_DUPLICATE_LINE';
  exception when others then
    if sqlerrm <> 'duplicate_goods_receipt_line' then raise; end if;
  end;

  -- Malformed quantity and over-receipt must be rejected.
  v_receipt_request := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_key||'-malformed',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line_id,'quantity','five'))
  );
  begin
    perform public.pos_receive_purchase_order(v_receipt_request);
    raise exception 'TEST_DID_NOT_REJECT_MALFORMED_LINE';
  exception when others then
    if sqlerrm <> 'invalid_goods_receipt_item' then raise; end if;
  end;

  v_receipt_request := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_key||'-over',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line_id,'quantity',6))
  );
  begin
    perform public.pos_receive_purchase_order(v_receipt_request);
    raise exception 'TEST_DID_NOT_REJECT_OVER_RECEIPT';
  exception when others then
    if sqlerrm <> 'goods_receipt_quantity_invalid' then raise; end if;
  end;

  -- The warehouse must still be active at receipt time.
  reset role;
  update public.warehouses set status='inactive' where id=f.warehouse_id;
  set local role authenticated;
  v_receipt_request := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_key||'-inactive-warehouse',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line_id,'quantity',1))
  );
  begin
    perform public.pos_receive_purchase_order(v_receipt_request);
    raise exception 'TEST_DID_NOT_REJECT_INACTIVE_WAREHOUSE';
  exception when others then
    if sqlerrm <> 'goods_receipt_warehouse_inactive' then raise; end if;
  end;
  reset role;
  update public.warehouses set status='active' where id=f.warehouse_id;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);

  -- Partial receipt, exact idempotent replay, then final receipt.
  v_receipt_request := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_key||'-partial',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line_id,'quantity',2))
  );
  v_receipt := public.pos_receive_purchase_order(v_receipt_request);
  v_replay := public.pos_receive_purchase_order(v_receipt_request);
  if v_receipt->>'status' <> 'partially_received'
     or v_replay->>'goods_receipt_id' is distinct from v_receipt->>'goods_receipt_id'
     or v_replay->>'replayed' is distinct from 'true' then
    raise exception 'PARTIAL_RECEIPT_OR_REPLAY_FAILED';
  end if;

  v_second := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_key||'-final',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line_id,'quantity',3))
  ));
  if v_second->>'status' <> 'received' then raise exception 'FINAL_RECEIPT_FAILED'; end if;

  select count(*) into v_status from public.goods_receipt_lines
  where organization_id=f.organization_id
    and goods_receipt_id in ((v_receipt->>'goods_receipt_id')::uuid,(v_second->>'goods_receipt_id')::uuid)
    and variant_id=f.variant_id and is_demo=false and demo_population_batch_id is null;
  if v_status <> 2 then raise exception 'RECEIPT_LINE_VARIANT_OR_DEMO_LINEAGE_FAILED'; end if;

  select count(*) into v_status from public.stock_movements
  where organization_id=f.organization_id and source_id=(v_po->>'purchase_order_id')::uuid
    and movement_type='purchase_receipt' and currency='EUR' and variant_id=f.variant_id;
  if v_status <> 2 then raise exception 'STOCK_MOVEMENT_CURRENCY_OR_VARIANT_FAILED'; end if;

  select quantity_received into v_status from public.purchase_order_lines
  where organization_id=f.organization_id and id=v_line_id;
  if v_status <> 5 then raise exception 'RECEIVED_QUANTITY_MISMATCH'; end if;

  update pg_temp.receipt_hardening_state
  set purchase_order_id=(v_po->>'purchase_order_id')::uuid,
      purchase_order_line_id=v_line_id,
      first_receipt_id=(v_receipt->>'goods_receipt_id')::uuid,
      second_receipt_id=(v_second->>'goods_receipt_id')::uuid
  where organization_id=f.organization_id;
end $$;
reset role;

-- Disabling the organization must reject a receipt replay as well.
update public.organizations set status='suspended'
where id=(select organization_id from pg_temp.receipt_hardening_fixture);

set local role authenticated;
do $$
declare f record; s record; req jsonb; msg text;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  select * into s from pg_temp.receipt_hardening_state;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);
  req:=jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key','receipt-valid-'||txid_current()::text||'-partial',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',2))
  );
  begin
    perform public.pos_receive_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_INACTIVE_ORG_RECEIPT_REPLAY';
  exception when others then
    get stacked diagnostics msg=message_text;
    if msg <> 'organization_not_active' then raise; end if;
  end;
end $$;
reset role;

rollback;
