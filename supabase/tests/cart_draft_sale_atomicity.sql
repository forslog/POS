-- Rollback-only integration regression for atomic cart-draft sale completion.
-- Uses an existing open register and a product with at least one sellable unit.
-- The sale, payment, stock ledger and draft transition are all rolled back.
begin;

create temporary table pos_cart_draft_sale_fixture on commit drop as
select m.organization_id,m.firebase_uid,s.store_id,s.register_id,s.id as session_id,
       w.id as warehouse_id,p.id as product_id,p.unit_price_minor
from public.organization_members m
join public.register_sessions s on s.organization_id=m.organization_id and s.status='open'
join public.warehouses w on w.organization_id=s.organization_id and w.store_id=s.store_id and w.status='active'
join public.products p on p.organization_id=m.organization_id and p.is_active=true and p.deleted_at is null
left join public.stock_balances sb on sb.organization_id=p.organization_id
  and sb.warehouse_id=w.id and sb.product_id=p.id and sb.variant_id is null
where m.is_active=true and m.status='active'
  and m.role in ('owner','admin','manager','cashier')
  and (p.track_stock=false or p.allow_negative_stock=true or coalesce(sb.quantity_on_hand,0)>=1)
order by s.opened_at desc
limit 1;

grant select on pos_cart_draft_sale_fixture to authenticated;
set local role authenticated;

do $$
declare
  f record;
  v_key text := 'test-draft-sale-' || txid_current()::text;
  v_draft jsonb;
  v_sale_request jsonb;
  v_sale jsonb;
  v_replay jsonb;
  v_completed_guard boolean := false;
begin
  select * into f from pg_temp.pos_cart_draft_sale_fixture;
  if not found then
    raise exception 'Test requires an active staff member, open session and product with sellable stock';
  end if;
  if f.unit_price_minor <= 0 then
    raise exception 'Test product must have a positive price';
  end if;

  perform set_config('request.jwt.claim.sub',f.firebase_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',f.firebase_uid,'role','authenticated')::text,true);

  v_draft := public.pos_save_cart_draft(jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'register_id',f.register_id,'register_session_id',f.session_id,
    'status','open','customer_name','',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)),
    'discount_minor',0,'payment_method','cash',
    'amount_tendered_minor',f.unit_price_minor,'idempotency_key',v_key
  ));

  v_sale_request := jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'warehouse_id',f.warehouse_id,'register_id',f.register_id,
    'register_session_id',f.session_id,'idempotency_key','sale-'||v_key,
    'payment_method','cash','discount_minor',0,
    'amount_tendered_minor',f.unit_price_minor,'customer_name','',
    'draft_id',v_draft->>'id','draft_version',v_draft->>'version',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1))
  );

  v_sale := public.pos_finalize_sale(v_sale_request);
  if v_sale->>'draft_id' is distinct from v_draft->>'id' then
    raise exception 'Finalized sale did not return its linked draft';
  end if;

  begin
    perform public.pos_transition_cart_draft(
      f.organization_id,(v_draft->>'id')::uuid,2,'cancelled'
    );
  exception when sqlstate '55000' then
    v_completed_guard := true;
  end;
  if not v_completed_guard then
    raise exception 'Draft remained editable after sale finalization';
  end if;

  v_replay := public.pos_finalize_sale(v_sale_request);
  if v_replay->>'sale_id' is distinct from v_sale->>'sale_id' then
    raise exception 'Replayed sale returned a different sale ID';
  end if;
end;
$$;

reset role;
rollback;
