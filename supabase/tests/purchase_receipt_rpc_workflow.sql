-- Rollback-only integration test for supplier -> purchase order -> partial receipts.
-- Uses one existing active owner/admin organization, store, warehouse and product.
-- All suppliers, orders, receipts, stock movements and balance changes are rolled back.
begin;

create temporary table receipt_rpc_fixture on commit drop as
select o.id organization_id,m.firebase_uid customer_uid,s.id store_id,
       w.id warehouse_id,p.id product_id,o.currency,
       coalesce((select sum(m.quantity_delta) from public.stock_movements m
         where m.organization_id=o.id and m.warehouse_id=w.id
           and m.product_id=p.id and m.variant_id is null),0) initial_stock
from public.organizations o
join public.organization_members m on m.organization_id=o.id
  and m.is_active and m.status='active' and m.role in ('owner','admin')
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.warehouses w on w.organization_id=o.id and w.store_id=s.id and w.status='active'
join public.products p on p.organization_id=o.id and p.is_active and p.deleted_at is null
left join public.stock_balances sb on sb.organization_id=o.id
  and sb.warehouse_id=w.id and sb.product_id=p.id and sb.variant_id is null
where o.status='active' and o.deleted_at is null
order by o.created_at,m.created_at,s.created_at,w.created_at,p.created_at
limit 1;

create temporary table receipt_rpc_state(
  organization_id uuid not null,
  product_id uuid not null,
  warehouse_id uuid not null,
  initial_stock numeric not null,
  purchase_order_id uuid not null,
  purchase_order_line_id uuid not null,
  first_receipt_id uuid not null,
  second_receipt_id uuid not null
) on commit drop;

grant select on receipt_rpc_fixture to authenticated;
grant insert on receipt_rpc_state to authenticated;

set local role authenticated;
do $$
declare
  f record;
  v_supplier jsonb;
  v_po jsonb;
  v_po_replay jsonb;
  v_receipt_one jsonb;
  v_receipt_one_replay jsonb;
  v_receipt_two jsonb;
  v_supplier_key text := 'receipt-supplier-'||txid_current()::text;
  v_po_key text := 'receipt-po-'||txid_current()::text;
  v_receipt_key_one text := 'receipt-one-'||txid_current()::text;
  v_receipt_key_two text := 'receipt-two-'||txid_current()::text;
  v_line_id uuid;
  v_initial_stock numeric;
  v_request jsonb;
  v_receipt_request jsonb;
begin
  select * into f from pg_temp.receipt_rpc_fixture;
  if not found then
    raise exception 'No active owner/admin + store + warehouse + product fixture available';
  end if;
  perform set_config('request.jwt.claim.sub',f.customer_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',f.customer_uid,'role','authenticated')::text,true);

  -- Read the baseline before SET ROLE authenticated; stock projections are scoped by RLS.
  v_initial_stock := f.initial_stock;

  v_supplier := public.pos_create_supplier(jsonb_build_object(
    'organization_id',f.organization_id,
    'idempotency_key',v_supplier_key,
    'name','Rollback supplier test '||txid_current(),
    'contact_name','Integration Test',
    'phone','0000000000',
    'email','',
    'wilaya','Oran',
    'tax_number',''
  ));
  if nullif(v_supplier->>'supplier_id','') is null then
    raise exception 'Supplier RPC did not return supplier_id';
  end if;

  v_request := jsonb_build_object(
    'organization_id',f.organization_id,
    'store_id',f.store_id,
    'warehouse_id',f.warehouse_id,
    'supplier_id',(v_supplier->>'supplier_id')::uuid,
    'product_id',f.product_id,
    'quantity',2,
    'unit_cost_minor',1000,
    'note','Rollback-only partial receipt test',
    'idempotency_key',v_po_key
  );
  v_po := public.pos_create_purchase_order(v_request);
  v_po_replay := public.pos_create_purchase_order(v_request);
  if v_po->>'purchase_order_id' is distinct from v_po_replay->>'purchase_order_id'
     or v_po_replay->>'replayed' is distinct from 'true' then
    raise exception 'Purchase order idempotency replay failed';
  end if;
  v_line_id := (v_po->'line'->>'id')::uuid;

  v_receipt_request := jsonb_build_object(
    'organization_id',f.organization_id,
    'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_receipt_key_one,
    'items',jsonb_build_array(jsonb_build_object(
      'purchase_order_line_id',v_line_id,'quantity',1
    ))
  );
  v_receipt_one := public.pos_receive_purchase_order(v_receipt_request);
  v_receipt_one_replay := public.pos_receive_purchase_order(v_receipt_request);
  if v_receipt_one->>'status' is distinct from 'partially_received'
     or v_receipt_one->>'goods_receipt_id' is distinct from v_receipt_one_replay->>'goods_receipt_id'
     or v_receipt_one_replay->>'replayed' is distinct from 'true' then
    raise exception 'Partial receipt or receipt idempotency failed';
  end if;

  v_receipt_two := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,
    'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_receipt_key_two,
    'items',jsonb_build_array(jsonb_build_object(
      'purchase_order_line_id',v_line_id,'quantity',1
    ))
  ));
  if v_receipt_two->>'status' is distinct from 'received' then
    raise exception 'Second receipt did not close the purchase order';
  end if;

  insert into pg_temp.receipt_rpc_state values(
    f.organization_id,f.product_id,f.warehouse_id,v_initial_stock,
    (v_po->>'purchase_order_id')::uuid,v_line_id,
    (v_receipt_one->>'goods_receipt_id')::uuid,
    (v_receipt_two->>'goods_receipt_id')::uuid
  );
end;
$$;
reset role;

do $$
declare
  s record;
  v_quantity numeric;
  v_received numeric;
  v_receipt_lines integer;
  v_movements integer;
  v_currency text;
begin
  select * into s from pg_temp.receipt_rpc_state;
  if not found then raise exception 'Receipt test state missing'; end if;

  select b.quantity_on_hand into v_quantity
  from public.stock_balances b
  where b.organization_id=s.organization_id and b.warehouse_id=s.warehouse_id
    and b.product_id=s.product_id and b.variant_id is null;
  if coalesce(v_quantity,0)<>s.initial_stock+2 then
    raise exception 'Stock projection mismatch: expected %, got %',s.initial_stock+2,v_quantity;
  end if;

  select l.quantity_received into v_received
  from public.purchase_order_lines l
  where l.organization_id=s.organization_id and l.id=s.purchase_order_line_id;
  if v_received<>2 then raise exception 'Purchase line received quantity mismatch: %',v_received; end if;

  select count(*) into v_receipt_lines from public.goods_receipt_lines l
  where l.organization_id=s.organization_id
    and l.goods_receipt_id in (s.first_receipt_id,s.second_receipt_id);
  if v_receipt_lines<>2 then raise exception 'Expected 2 receipt lines, got %',v_receipt_lines; end if;

  select count(*) into v_movements from public.stock_movements m
  where m.organization_id=s.organization_id and m.source_type='purchase_order'
    and m.source_id=s.purchase_order_id and m.movement_type='purchase_receipt';
  if v_movements<>2 then raise exception 'Expected 2 immutable receipt movements, got %',v_movements; end if;

  select p.currency into v_currency from public.purchase_orders p
  where p.organization_id=s.organization_id and p.id=s.purchase_order_id;
  if v_currency is null then raise exception 'Purchase order currency missing'; end if;
end;
$$;

rollback;
