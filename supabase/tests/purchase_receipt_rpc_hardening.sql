-- Rollback-only hardening regression for purchase orders and goods receipts.
-- Requires an active owner/admin fixture. Every mutation is rolled back.

begin;

-- SECURITY DEFINER ownership, empty search_path and least-privilege EXECUTE ACLs.
do $security$
declare v_total integer; v_invalid integer;
begin
  select count(*),count(*) filter (
    where not p.prosecdef
       or pg_get_userbyid(p.proowner)<>'postgres'
       or not coalesce(p.proconfig,array[]::text[]) @> array['search_path=""']::text[]
       or not has_function_privilege('authenticated',p.oid,'EXECUTE')
       or has_function_privilege('anon',p.oid,'EXECUTE')
  ) into v_total,v_invalid
  from pg_proc p
  where p.pronamespace='public'::regnamespace
    and p.proname in ('pos_create_web_order','pos_create_purchase_order','pos_receive_purchase_order');
  if v_total<>3 or v_invalid<>0 then
    raise exception 'PURCHASING_CHECKOUT_SECURITY_SURFACE_INVALID: total %, invalid %',v_total,v_invalid;
  end if;
end $security$;

-- Receipt authorization must precede the purchase-order row lock.
do $receipt_lock_order$
declare v_def text; v_auth integer; v_lock integer;
begin
  v_def:=pg_get_functiondef('public.pos_receive_purchase_order(jsonb)'::regprocedure);
  v_auth:=position('if not found or v_member.role not in' in lower(v_def));
  v_lock:=position('for update' in lower(v_def));
  if v_auth=0 or v_lock=0 or v_auth>v_lock then
    raise exception 'PURCHASE_RECEIPT_LOCKS_BEFORE_AUTHORIZATION';
  end if;
end;
$receipt_lock_order$;

create temporary table receipt_hardening_fixture on commit drop as
select o.id organization_id, m.firebase_uid actor_uid, s.id store_id,
       w.id warehouse_id, p.id product_id, o.currency original_currency,
       null::uuid variant_id, null::uuid batch_id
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
  organization_id uuid not null, actor_uid text not null,
  store_id uuid not null, warehouse_id uuid not null, product_id uuid not null,
  variant_id uuid not null, supplier_id uuid not null,
  purchase_order_id uuid, purchase_order_line_id uuid,
  first_receipt_id uuid, second_receipt_id uuid
) on commit drop;

grant select on receipt_hardening_fixture to authenticated;
grant select,insert,update on receipt_hardening_state to authenticated;

do $$
declare f record; v_variant uuid; v_batch uuid;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  if not found then raise exception 'NO_ACTIVE_ADMIN_FIXTURE'; end if;
  insert into public.product_variants(
    organization_id,product_id,sku,name,attributes,unit,is_active
  ) values (
    f.organization_id,f.product_id,'AUDIT-VARIANT-'||txid_current()::text,
    'Rollback audit variant','{"audit":true}'::jsonb,'piece',true
  ) returning id into v_variant;
  insert into public.demo_population_batches(
    organization_id,store_id,batch_key,created_by,status
  ) values(
    f.organization_id,f.store_id,'audit-receipt-lineage-'||txid_current()::text,f.actor_uid,'active'
  ) returning id into v_batch;
  update pg_temp.receipt_hardening_fixture set variant_id=v_variant,batch_id=v_batch;
  update public.organizations set currency='EUR' where id=f.organization_id;
end $$;

-- Create a supplier under the authenticated staff identity.
set local role authenticated;
do $$
declare f record; v_supplier jsonb;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);
  v_supplier:=public.pos_create_supplier(jsonb_build_object(
    'organization_id',f.organization_id,
    'idempotency_key','receipt-hardening-'||txid_current()::text||'-supplier',
    'name','Receipt hardening rollback supplier','contact_name','Audit',
    'phone','0000000000','email','','wilaya','Oran','tax_number',''
  ));
  insert into pg_temp.receipt_hardening_state(
    organization_id,actor_uid,store_id,warehouse_id,product_id,variant_id,supplier_id
  ) values(f.organization_id,f.actor_uid,f.store_id,f.warehouse_id,f.product_id,f.variant_id,
    (v_supplier->>'supplier_id')::uuid);
end $$;
reset role;

-- Inactive organizations must not accept a new purchase order.
update public.organizations set status='suspended'
where id=(select organization_id from pg_temp.receipt_hardening_fixture);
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
    if sqlerrm<>'organization_not_active' then raise; end if;
  end;
end $$;
reset role;
update public.organizations set status='active',currency='EUR'
where id=(select organization_id from pg_temp.receipt_hardening_fixture);

-- Create the actual purchase order and verify variant + configured currency.
set local role authenticated;
do $$
declare f record; s record; v_po jsonb; v_line uuid; v_currency text; v_snapshot_name text; v_snapshot_sku text;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  select * into s from pg_temp.receipt_hardening_state;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);
  v_po:=public.pos_create_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,'warehouse_id',f.warehouse_id,
    'supplier_id',s.supplier_id,'product_id',f.product_id,'variant_id',f.variant_id,
    'quantity',5,'unit_cost_minor',1234,'idempotency_key','receipt-hardening-'||txid_current()::text||'-po'
  ));
  v_line:=(v_po->'line'->>'id')::uuid;
  if (v_po->'line'->>'variant_id')::uuid is distinct from f.variant_id then
    raise exception 'PURCHASE_ORDER_VARIANT_NOT_PRESERVED';
  end if;
  select description_snapshot,sku_snapshot into v_snapshot_name,v_snapshot_sku
  from public.purchase_order_lines
  where organization_id=f.organization_id and id=v_line;
  if v_snapshot_name<>'Rollback audit variant'
     or v_snapshot_sku not like 'AUDIT-VARIANT-%' then
    raise exception 'PURCHASE_ORDER_VARIANT_SNAPSHOT_NOT_PRESERVED';
  end if;
  select currency into v_currency from public.purchase_orders
  where organization_id=f.organization_id and id=(v_po->>'purchase_order_id')::uuid;
  if v_currency<>'EUR' then raise exception 'PURCHASE_ORDER_CURRENCY_MISMATCH:%',v_currency; end if;
  update pg_temp.receipt_hardening_state
  set purchase_order_id=(v_po->>'purchase_order_id')::uuid,purchase_order_line_id=v_line
  where organization_id=f.organization_id;
end $$;
reset role;

-- A warehouse disabled after PO creation must block receiving.
update public.warehouses set status='inactive'
where id=(select warehouse_id from pg_temp.receipt_hardening_fixture);
set local role authenticated;
do $$
declare f record; s record; req jsonb;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  select * into s from pg_temp.receipt_hardening_state;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);
  req:=jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key','receipt-hardening-'||txid_current()::text||'-inactive-warehouse',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',1))
  );
  begin
    perform public.pos_receive_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_INACTIVE_WAREHOUSE';
  exception when others then
    if sqlerrm<>'goods_receipt_store_warehouse_inactive' then raise; end if;
  end;
end $$;
reset role;
update public.warehouses set status='active'
where id=(select warehouse_id from pg_temp.receipt_hardening_fixture);

-- Validate unknown/duplicate/malformed/over-quantity payloads, then partial + final receipts.
set local role authenticated;
do $$
declare
  f record; s record; req jsonb; result jsonb; replay jsonb; final_result jsonb;
  v_key text:='receipt-hardening-'||txid_current()::text;
  v_count integer; v_received numeric; v_currency text; v_snapshot_name text; v_snapshot_sku text;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  select * into s from pg_temp.receipt_hardening_state;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);
  perform set_config('app.populate_org_id',f.organization_id::text,true);
  perform set_config('app.populate_batch_id',f.batch_id::text,true);

  req:=jsonb_build_object('organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key',v_key||'-unknown',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',gen_random_uuid(),'quantity',1)));
  begin
    perform public.pos_receive_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_UNKNOWN_LINE';
  exception when others then if sqlerrm<>'goods_receipt_line_not_in_purchase_order' then raise; end if; end;

  req:=jsonb_build_object('organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key',v_key||'-duplicate',
    'items',jsonb_build_array(
      jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',1),
      jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',1)));
  begin
    perform public.pos_receive_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_DUPLICATE_LINE';
  exception when others then if sqlerrm<>'duplicate_goods_receipt_line' then raise; end if; end;

  req:=jsonb_build_object('organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key',v_key||'-malformed',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity','five')));
  begin
    perform public.pos_receive_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_MALFORMED_LINE';
  exception when others then if sqlerrm<>'invalid_goods_receipt_item_shape' then raise; end if; end;

  req:=jsonb_build_object('organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key',v_key||'-over',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',6)));
  begin
    perform public.pos_receive_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_OVER_RECEIPT';
  exception when others then if sqlerrm not like 'goods_receipt_quantity_invalid:%' then raise; end if; end;

  req:=jsonb_build_object('organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key',v_key||'-partial',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',2)));
  result:=public.pos_receive_purchase_order(req);
  replay:=public.pos_receive_purchase_order(req);
  if result->>'status'<>'partially_received'
     or replay->>'goods_receipt_id' is distinct from result->>'goods_receipt_id'
     or replay->>'replayed' is distinct from 'true' then
    raise exception 'PARTIAL_RECEIPT_OR_REPLAY_FAILED';
  end if;

  final_result:=public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key',v_key||'-final',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',3))));
  if final_result->>'status'<>'received' then raise exception 'FINAL_RECEIPT_FAILED'; end if;

  select count(*) into v_count from public.goods_receipt_lines
  where organization_id=f.organization_id
    and goods_receipt_id in ((result->>'goods_receipt_id')::uuid,(final_result->>'goods_receipt_id')::uuid)
    and variant_id=f.variant_id and is_demo=true and demo_population_batch_id=f.batch_id;
  if v_count<>2 then raise exception 'RECEIPT_LINE_VARIANT_OR_DEMO_LINEAGE_FAILED'; end if;

  select count(*) into v_count from public.stock_movements
  where organization_id=f.organization_id and source_id=s.purchase_order_id
    and movement_type='purchase_receipt' and currency='EUR' and variant_id=f.variant_id;
  if v_count<>2 then raise exception 'STOCK_MOVEMENT_CURRENCY_OR_VARIANT_FAILED'; end if;

  select quantity_received into v_received from public.purchase_order_lines
  where organization_id=f.organization_id and id=s.purchase_order_line_id;
  if v_received<>5 then raise exception 'RECEIVED_QUANTITY_MISMATCH'; end if;

  update pg_temp.receipt_hardening_state
  set first_receipt_id=(result->>'goods_receipt_id')::uuid,
      second_receipt_id=(final_result->>'goods_receipt_id')::uuid
  where organization_id=f.organization_id;
end $$;
reset role;

-- Inactive organizations must also reject an otherwise valid idempotent receipt replay.
update public.organizations set status='suspended'
where id=(select organization_id from pg_temp.receipt_hardening_fixture);
set local role authenticated;
do $$
declare f record; s record; req jsonb;
begin
  select * into f from pg_temp.receipt_hardening_fixture;
  select * into s from pg_temp.receipt_hardening_state;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);
  req:=jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',s.purchase_order_id,
    'idempotency_key','receipt-hardening-'||txid_current()::text||'-partial',
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',s.purchase_order_line_id,'quantity',2))
  );
  begin
    perform public.pos_receive_purchase_order(req);
    raise exception 'TEST_DID_NOT_REJECT_INACTIVE_ORG_REPLAY';
  exception when others then if sqlerrm<>'organization_not_active' then raise; end if; end;
end $$;
reset role;

rollback;
