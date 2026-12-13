-- Rollback-only regression tests for hardened purchasing RPCs.
-- Requires the additive patch in supabase/patches/purchasing_rpc_hardening.sql.
begin;

create temporary table purchasing_hardening_fixture on commit drop as
select o.id organization_id,m.firebase_uid actor_uid,s.id store_id,w.id warehouse_id,
       p.id product_id,pv.id variant_id,o.currency,
       coalesce(sb.quantity_on_hand,
         (select coalesce(sum(sm.quantity_delta),0) from public.stock_movements sm
          where sm.organization_id=o.id and sm.warehouse_id=w.id
            and sm.product_id=p.id and sm.variant_id is not distinct from pv.id),0) initial_stock
from public.organizations o
join public.organization_members m on m.organization_id=o.id
  and m.is_active and m.status='active' and m.role in ('owner','admin')
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.warehouses w on w.organization_id=o.id and w.store_id=s.id and w.status='active'
join public.products p on p.organization_id=o.id and p.is_active and p.deleted_at is null
left join lateral (
  select pv0.id from public.product_variants pv0
  where pv0.organization_id=o.id and pv0.product_id=p.id and pv0.is_active
  order by pv0.created_at limit 1
) pv on true
left join public.stock_balances sb on sb.organization_id=o.id
  and sb.warehouse_id=w.id and sb.product_id=p.id and sb.variant_id is not distinct from pv.id
where o.status='active' and o.deleted_at is null
  and not exists(select 1 from public.stock_counts c
    where c.organization_id=o.id and c.warehouse_id=w.id and c.status='in_progress')
order by o.created_at,m.created_at,s.created_at,w.created_at,p.created_at
limit 1;

create temporary table purchasing_hardening_state(
  organization_id uuid, product_id uuid, warehouse_id uuid, variant_id uuid,
  initial_stock numeric, purchase_order_id uuid, line_id uuid,
  first_receipt_id uuid, final_receipt_id uuid, currency text
) on commit drop;

grant select on purchasing_hardening_fixture to authenticated;
grant insert on purchasing_hardening_state to authenticated;

set local role authenticated;
do $test$
declare
  f record;
  v_supplier jsonb;
  v_po jsonb;
  v_line uuid;
  v_partial jsonb;
  v_partial_replay jsonb;
  v_final jsonb;
  v_final_replay jsonb;
  v_bad jsonb;
  v_initial numeric;
  v_supplier_key text := 'harden-supplier-'||txid_current();
  v_po_key text := 'harden-po-'||txid_current();
  v_partial_key text := 'harden-partial-'||txid_current();
  v_final_key text := 'harden-final-'||txid_current();
begin
  select * into f from pg_temp.purchasing_hardening_fixture;
  if not found then raise exception 'No purchasing fixture'; end if;
  perform set_config('request.jwt.claim.sub',f.actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor_uid,'role','authenticated')::text,true);

  v_supplier := public.pos_create_supplier(jsonb_build_object(
    'organization_id',f.organization_id,'idempotency_key',v_supplier_key,
    'name','Hardening supplier '||txid_current(),'contact_name','QA',
    'phone','0000000000','email','','wilaya','Oran'
  ));
  v_po := public.pos_create_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,'warehouse_id',f.warehouse_id,
    'supplier_id',(v_supplier->>'supplier_id')::uuid,'product_id',f.product_id,
    'variant_id',f.variant_id,'quantity',2,'unit_cost_minor',1000,
    'idempotency_key',v_po_key
  ));
  if v_po->>'currency' is distinct from f.currency then
    raise exception 'Purchase order currency did not follow organization currency';
  end if;
  v_line := (v_po->'line'->>'id')::uuid;
  if (v_po->'line'->>'variant_id')::uuid is distinct from f.variant_id then
    raise exception 'Purchase order line variant snapshot mismatch';
  end if;

  v_bad := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key','harden-duplicate-'||txid_current(),
    'items',jsonb_build_array(
      jsonb_build_object('purchase_order_line_id',v_line,'quantity',0.5),
      jsonb_build_object('purchase_order_line_id',v_line,'quantity',0.5)
    )
  );
  begin
    perform public.pos_receive_purchase_order(v_bad);
    raise exception 'Duplicate receipt line was accepted';
  exception when sqlstate '22023' then null;
  end;

  v_bad := jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key','harden-unknown-'||txid_current(),
    'items',jsonb_build_array(
      jsonb_build_object('purchase_order_line_id',gen_random_uuid(),'quantity',0.5)
    )
  );
  begin
    perform public.pos_receive_purchase_order(v_bad);
    raise exception 'Unknown receipt line was accepted';
  exception when sqlstate '22023' then null;
  end;

  v_partial := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_partial_key,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',0.5))
  ));
  v_partial_replay := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_partial_key,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',0.5))
  ));
  if v_partial->>'status'<>'partially_received' or v_partial_replay->>'replayed'<>'true' then
    raise exception 'Partial receipt replay failed';
  end if;

  v_final := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_final_key,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',1.5))
  ));
  v_final_replay := public.pos_receive_purchase_order(jsonb_build_object(
    'organization_id',f.organization_id,'purchase_order_id',(v_po->>'purchase_order_id')::uuid,
    'idempotency_key',v_final_key,
    'items',jsonb_build_array(jsonb_build_object('purchase_order_line_id',v_line,'quantity',1.5))
  ));
  if v_final->>'status'<>'received' or v_final_replay->>'replayed'<>'true' then
    raise exception 'Full receipt replay failed';
  end if;

  insert into pg_temp.purchasing_hardening_state values(
    f.organization_id,f.product_id,f.warehouse_id,f.variant_id,f.initial_stock,
    (v_po->>'purchase_order_id')::uuid,v_line,
    (v_partial->>'goods_receipt_id')::uuid,(v_final->>'goods_receipt_id')::uuid,f.currency
  );
end;
$test$;
reset role;

do $verify$
declare
  s record;
  v_stock numeric;
  v_received numeric;
  v_receipt_lines integer;
  v_movements integer;
begin
  select * into s from pg_temp.purchasing_hardening_state;
  if not found then raise exception 'Missing purchasing test state'; end if;
  select b.quantity_on_hand into v_stock from public.stock_balances b
  where b.organization_id=s.organization_id and b.warehouse_id=s.warehouse_id
    and b.product_id=s.product_id and b.variant_id is not distinct from s.variant_id;
  if coalesce(v_stock,0)<>s.initial_stock+2 then
    raise exception 'Stock projection mismatch: expected %, got %',s.initial_stock+2,v_stock;
  end if;
  select l.quantity_received into v_received from public.purchase_order_lines l
  where l.organization_id=s.organization_id and l.id=s.line_id;
  if v_received<>2 then raise exception 'Purchase line received quantity mismatch'; end if;
  select count(*) into v_receipt_lines from public.goods_receipt_lines l
  where l.organization_id=s.organization_id and l.goods_receipt_id in (s.first_receipt_id,s.final_receipt_id)
    and l.variant_id is not distinct from s.variant_id;
  if v_receipt_lines<>2 then raise exception 'Receipt line variant/quantity rows mismatch'; end if;
  select count(*) into v_movements from public.stock_movements m
  where m.organization_id=s.organization_id and m.source_type='purchase_order'
    and m.source_id=s.purchase_order_id and m.movement_type='purchase_receipt';
  if v_movements<>2 then raise exception 'Expected two immutable ledger movements'; end if;
end;
$verify$;

rollback;
