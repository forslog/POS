-- Atomic stock adjustment / receipt against the movement ledger and balance projection.
create or replace function public.pos_adjust_stock(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_warehouse uuid := nullif(p_request->>'warehouse_id','')::uuid;
  v_product uuid := nullif(p_request->>'product_id','')::uuid;
  v_delta numeric := (p_request->>'quantity_delta')::numeric;
  v_reason text := coalesce(p_request->>'reason','adjustment');
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_hash text;
  v_member public.organization_members%rowtype;
  v_product_row public.products%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_balance numeric;
  v_movement_id uuid := gen_random_uuid();
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if v_org is null or v_store is null or v_warehouse is null or v_product is null
     or v_key is null or length(v_key)<8 or length(v_key)>200
     or v_delta=0 or abs(v_delta)>100000000
     or v_reason not in ('purchase_receipt','adjustment') then
    raise exception 'invalid_stock_adjustment_request' using errcode = '22023';
  end if;

  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active'
  for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'stock_adjustment_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id=v_org and s.member_id=v_member.id and s.store_id=v_store
  ) then raise exception 'store_scope_denied' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.warehouses w
    where w.organization_id=v_org and w.id=v_warehouse and w.store_id=v_store and w.status='active'
  ) then raise exception 'warehouse_scope_invalid' using errcode = '42501'; end if;

  select * into v_product_row from public.products p
  where p.organization_id=v_org and p.id=v_product and p.is_active and p.deleted_at is null
  for share;
  if not found then raise exception 'product_not_found' using errcode = 'P0002'; end if;

  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_key, 3));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash <> v_hash then raise exception 'idempotency_key_payload_conflict' using errcode = '23505'; end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_warehouse::text || ':' || v_product::text, 4));
  insert into public.stock_balances (
    organization_id,warehouse_id,product_id,quantity_on_hand,quantity_reserved
  ) values (v_org,v_warehouse,v_product,0,0)
  on conflict (organization_id,warehouse_id,product_id,variant_id) do nothing;

  select quantity_on_hand into v_balance from public.stock_balances
  where organization_id=v_org and warehouse_id=v_warehouse and product_id=v_product and variant_id is null
  for update;
  if v_product_row.track_stock and not v_product_row.allow_negative_stock and v_balance + v_delta < 0 then
    raise exception 'stock_cannot_be_negative' using errcode = '23514';
  end if;

  insert into public.stock_movements (
    id,organization_id,warehouse_id,product_id,movement_type,quantity_delta,
    unit_cost_minor,currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
  ) values (
    v_movement_id,v_org,v_warehouse,v_product,
    case when v_reason='purchase_receipt' then 'purchase_receipt' else 'adjustment' end,
    v_delta,v_product_row.cost_price_minor,'DZD','manual_adjustment',v_product,
    v_key,v_uid,now()
  );

  update public.stock_balances set quantity_on_hand=quantity_on_hand+v_delta,updated_at=now()
  where organization_id=v_org and warehouse_id=v_warehouse and product_id=v_product and variant_id is null;

  insert into public.audit_logs (
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    v_org,v_store,v_uid,'stock.adjusted','product',v_product,
    jsonb_build_object('quantity_delta',v_delta,'reason',v_reason,'warehouse_id',v_warehouse,'balance_after',v_balance+v_delta)
  );

  v_result := jsonb_build_object(
    'movement_id',v_movement_id,'organization_id',v_org,'warehouse_id',v_warehouse,
    'product_id',v_product,'quantity_delta',v_delta,'reason',v_reason,
    'idempotency_key',v_key,'balance_after',v_balance+v_delta,'occurred_at',now()
  );
  insert into public.mutation_receipts (
    organization_id,idempotency_key,payload_hash,entity_type,entity_id,result
  ) values (v_org,v_key,v_hash,'stock_movement',v_movement_id,v_result);
  return v_result || jsonb_build_object('replayed',false);
end;
$$;

revoke all on function public.pos_adjust_stock(jsonb) from public, anon;
grant execute on function public.pos_adjust_stock(jsonb) to authenticated;
