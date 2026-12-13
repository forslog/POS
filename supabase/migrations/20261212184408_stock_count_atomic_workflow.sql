-- Atomic inventory count workflow. Stock ledger remains the source of truth.
alter table public.stock_counts
  add column if not exists idempotency_key text,
  add column if not exists payload_hash text,
  add column if not exists notes text,
  add column if not exists cancel_reason text,
  add column if not exists snapshot_at timestamptz,
  add column if not exists cancelled_by text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists final_result jsonb;

alter table public.stock_count_lines
  add column if not exists count_note text,
  add column if not exists product_sku_snapshot text,
  add column if not exists product_name_snapshot text,
  add column if not exists variant_sku_snapshot text,
  add column if not exists variant_name_snapshot text,
  add column if not exists unit_snapshot text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='stock_counts_status_check' and conrelid='public.stock_counts'::regclass) then
    alter table public.stock_counts add constraint stock_counts_status_check
      check (status in ('draft','in_progress','completed','cancelled')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname='stock_count_lines_counted_quantity_check' and conrelid='public.stock_count_lines'::regclass) then
    alter table public.stock_count_lines add constraint stock_count_lines_counted_quantity_check
      check (counted_quantity is null or (counted_quantity >= 0 and counted_quantity <= 1000000000000)) not valid;
  end if;
end $$;

alter table public.stock_counts validate constraint stock_counts_status_check;
alter table public.stock_count_lines validate constraint stock_count_lines_counted_quantity_check;

create unique index if not exists stock_counts_idempotency_uidx
  on public.stock_counts (organization_id, idempotency_key)
  where idempotency_key is not null;
create unique index if not exists stock_counts_one_active_per_warehouse_uidx
  on public.stock_counts (organization_id, warehouse_id)
  where status = 'in_progress';
create unique index if not exists stock_count_lines_identity_uidx
  on public.stock_count_lines (organization_id, stock_count_id, product_id, variant_id)
  nulls not distinct;
create index if not exists stock_count_lines_count_lookup_idx
  on public.stock_count_lines (organization_id, stock_count_id, product_id);

-- A NULL variant is a real base-product stock identity; enforce uniqueness for it too.
alter table public.stock_balances
  drop constraint if exists stock_balances_organization_id_warehouse_id_product_id_vari_key;
create unique index if not exists stock_balances_identity_nulls_not_distinct_uidx
  on public.stock_balances (organization_id, warehouse_id, product_id, variant_id)
  nulls not distinct;

-- The system Owner has store scope without an organization membership.
create or replace function private.has_store_access(p_organization_id uuid, p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_system_owner()
    or exists (
      select 1
      from public.organization_members m
      where m.organization_id = p_organization_id
        and m.firebase_uid = (select auth.jwt() ->> 'sub')
        and m.status = 'active'
        and m.is_active = true
        and (
          m.role in ('owner','admin')
          or exists (
            select 1 from public.member_store_scopes s
            where s.organization_id = m.organization_id
              and s.member_id = m.id
              and s.store_id = p_store_id
          )
        )
    );
$$;

revoke all on function private.has_store_access(uuid,uuid) from public, anon;
grant execute on function private.has_store_access(uuid,uuid) to authenticated, service_role;

-- Movement writers take a shared warehouse lock; an active count owns the exclusive lock.
create or replace function private.guard_stock_movement_during_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source_type = 'stock_count' then
    if new.source_id is null or not exists (
      select 1 from public.stock_counts c
      where c.organization_id = new.organization_id
        and c.warehouse_id = new.warehouse_id
        and c.id = new.source_id
        and c.status = 'in_progress'
    ) then
      raise exception 'stock_count_movement_without_active_count' using errcode = '42501';
    end if;
    return new;
  end if;

  perform pg_advisory_xact_lock_shared(
    hashtextextended(new.organization_id::text || ':' || new.warehouse_id::text, 11)
  );

  if exists (
    select 1 from public.stock_counts c
    where c.organization_id = new.organization_id
      and c.warehouse_id = new.warehouse_id
      and c.status = 'in_progress'
  ) then
    raise exception 'stock_count_in_progress' using errcode = '55006';
  end if;
  return new;
end;
$$;

drop trigger if exists stock_movements_guard_active_count on public.stock_movements;
create trigger stock_movements_guard_active_count
before insert on public.stock_movements
for each row execute function private.guard_stock_movement_during_count();

CREATE OR REPLACE FUNCTION public.pos_adjust_stock(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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

  -- Acquire the shared warehouse lock before touching stock balance rows.
  perform pg_advisory_xact_lock_shared(hashtextextended(v_org::text || ':' || v_warehouse::text, 11));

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
$function$;


CREATE OR REPLACE FUNCTION public.pos_finalize_sale_v1_internal(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_register uuid := nullif(p_request->>'register_id','')::uuid;
  v_warehouse uuid := nullif(p_request->>'warehouse_id','')::uuid;
  v_session_id uuid := nullif(p_request->>'register_session_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_method text := coalesce(p_request->>'payment_method','');
  v_discount bigint := coalesce((p_request->>'discount_minor')::bigint,0);
  v_tendered bigint := coalesce((p_request->>'amount_tendered_minor')::bigint,0);
  v_member public.organization_members%rowtype;
  v_session public.register_sessions%rowtype;
  v_sale_id uuid;
  v_sale_number text;
  v_payload_hash text;
  v_existing public.sales%rowtype;
  v_item jsonb;
  v_product public.products%rowtype;
  v_qty numeric;
  v_line_total bigint;
  v_line_tax bigint;
  v_line_discount bigint;
  v_net_line_total bigint;
  v_discount_remainder bigint := 0;
  v_line_index integer := 0;
  v_subtotal bigint := 0;
  v_tax bigint := 0;
  v_total bigint;
  v_change bigint := 0;
  v_max_discount bigint;
  v_stock numeric;
  v_line_id uuid;
  v_lines jsonb := '[]'::jsonb;
  v_line_count integer := 0;
  v_event_id uuid := gen_random_uuid();
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if v_org is null or v_store is null or v_register is null or v_warehouse is null
     or v_session_id is null or v_key is null or length(v_key) < 8 or length(v_key) > 200
     or jsonb_typeof(p_request->'items') <> 'array'
     or jsonb_array_length(p_request->'items') = 0 then
    raise exception 'invalid_sale_request' using errcode = '22023';
  end if;
  if v_method not in ('cash','card','mixed') then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  if v_discount < 0 or v_tendered < 0 then
    raise exception 'invalid_payment_amount' using errcode = '22023';
  end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = v_org and m.firebase_uid = v_uid
    and m.is_active = true and m.status = 'active'
  for share;
  if not found or v_member.role not in ('owner','admin','manager','cashier') then
    raise exception 'sale_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id = v_org and s.member_id = v_member.id and s.store_id = v_store
  ) then
    raise exception 'store_scope_denied' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_key, 0));

  select * into v_existing from public.sales
  where organization_id = v_org and idempotency_key = v_key;
  if found then
    v_payload_hash := md5((p_request - 'client_sale_id' - 'created_at')::text);
    if v_existing.notes is distinct from ('pos-payload:' || v_payload_hash) then
      raise exception 'idempotency_key_payload_conflict' using errcode = '23505';
    end if;
    return jsonb_build_object('replayed', true, 'sale_id', v_existing.id,
      'sale_number', v_existing.sale_number, 'status', v_existing.status,
      'total_minor', v_existing.total_minor, 'idempotency_key', v_key);
  end if;

  select * into v_session from public.register_sessions
  where organization_id = v_org and id = v_session_id
    and store_id = v_store and register_id = v_register and status = 'open'
  for update;
  if not found then
    raise exception 'open_register_session_required' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.warehouses w
    where w.organization_id = v_org and w.id = v_warehouse
      and w.store_id = v_store and w.status = 'active'
  ) then
    raise exception 'warehouse_scope_invalid' using errcode = '42501';
  end if;

  -- Shared warehouse lock: stock counts take the exclusive form before snapshot/finalization.
  perform pg_advisory_xact_lock_shared(hashtextextended(v_org::text || ':' || v_warehouse::text, 11));

  v_payload_hash := md5((p_request - 'client_sale_id' - 'created_at')::text);

  -- Lock product and balance rows in stable product-id order to avoid deadlocks.
  for v_item in
    select value from jsonb_array_elements(p_request->'items')
    order by (value->>'product_id')::uuid
  loop
    if nullif(v_item->>'product_id','') is null then
      raise exception 'sale_item_product_required' using errcode = '22023';
    end if;
    v_qty := (v_item->>'quantity')::numeric;
    if v_qty <= 0 or v_qty > 1000000 then
      raise exception 'sale_item_quantity_invalid' using errcode = '22023';
    end if;
    select * into v_product from public.products p
    where p.organization_id = v_org and p.id = (v_item->>'product_id')::uuid
      and p.is_active = true and p.deleted_at is null
    for share;
    if not found then
      raise exception 'sale_product_unavailable' using errcode = 'P0002';
    end if;

    insert into public.stock_balances (
      organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved
    ) values (v_org, v_warehouse, v_product.id, 0, 0)
    on conflict (organization_id, warehouse_id, product_id, variant_id) do nothing;

    select quantity_on_hand into v_stock from public.stock_balances
    where organization_id = v_org and warehouse_id = v_warehouse
      and product_id = v_product.id and variant_id is null
    for update;

    if v_product.track_stock and not v_product.allow_negative_stock and v_stock < v_qty then
      raise exception 'insufficient_stock:%:%', v_product.name, v_stock using errcode = '23514';
    end if;

    v_line_total := round(v_product.unit_price_minor * v_qty)::bigint;
    v_subtotal := v_subtotal + v_line_total;
    v_line_count := v_line_count + 1;
  end loop;

  v_max_discount := floor(v_subtotal * v_member.max_discount_bps / 10000.0)::bigint;
  if v_discount > v_max_discount or v_discount >= v_subtotal then
    raise exception 'discount_limit_exceeded' using errcode = '42501';
  end if;
  select v_discount - coalesce(sum(floor(v_discount::numeric * line_total / v_subtotal)), 0)::bigint
    into v_discount_remainder
  from (
    select round(p.unit_price_minor * (item.value->>'quantity')::numeric)::bigint as line_total
    from jsonb_array_elements(p_request->'items') item
    join public.products p
      on p.organization_id = v_org and p.id = (item.value->>'product_id')::uuid
  ) line_amounts;
  if v_discount_remainder < 0 or v_discount_remainder >= v_line_count then
    raise exception 'discount_allocation_invariant_failed' using errcode = '23514';
  end if;

  -- Compute the final discounted VAT before inserting the immutable sale header.
  v_line_index := 0;
  for v_item in
    select value from jsonb_array_elements(p_request->'items')
    order by (value->>'product_id')::uuid
  loop
    v_qty := (v_item->>'quantity')::numeric;
    select * into v_product from public.products
    where organization_id = v_org and id = (v_item->>'product_id')::uuid;
    v_line_total := round(v_product.unit_price_minor * v_qty)::bigint;
    v_line_index := v_line_index + 1;
    v_line_discount := floor(v_discount::numeric * v_line_total / v_subtotal)::bigint;
    if v_line_index <= v_discount_remainder then
      v_line_discount := v_line_discount + 1;
    end if;
    v_net_line_total := v_line_total - v_line_discount;
    v_line_tax := round((v_net_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;
    v_tax := v_tax + v_line_tax;
  end loop;
  v_line_index := 0;

  v_total := v_subtotal - v_discount;
  if v_tendered < v_total then
    raise exception 'insufficient_tender' using errcode = '23514';
  end if;
  if v_method <> 'cash' and v_tendered <> v_total then
    raise exception 'non_cash_tender_must_match_total' using errcode = '22023';
  end if;
  if v_method = 'cash' then v_change := v_tendered - v_total; end if;

  v_sale_id := gen_random_uuid();
  v_sale_number := 'POS-' || to_char(now() at time zone 'Africa/Algiers','YYYYMMDD') || '-' || upper(substr(replace(v_sale_id::text,'-',''),1,8));

  insert into public.sales (
    id, organization_id, store_id, register_id, register_session_id,
    sale_number, status, channel, currency, subtotal_minor, discount_minor,
    tax_minor, total_minor, customer_snapshot, notes, idempotency_key,
    created_by, finalized_at
  ) values (
    v_sale_id, v_org, v_store, v_register, v_session_id,
    v_sale_number, 'completed', 'pos', 'DZD', v_subtotal, v_discount,
    v_tax, v_total,
    jsonb_build_object(
      'name', coalesce(p_request->>'customer_name',''),
      'amount_tendered_minor', v_tendered,
      'change_due_minor', v_change,
      'payment_method', v_method
    ),
    'pos-payload:' || v_payload_hash, v_key, v_uid, now()
  );

  for v_item in
    select value from jsonb_array_elements(p_request->'items')
    order by (value->>'product_id')::uuid
  loop
    v_qty := (v_item->>'quantity')::numeric;
    select * into v_product from public.products
    where organization_id = v_org and id = (v_item->>'product_id')::uuid;
    v_line_total := round(v_product.unit_price_minor * v_qty)::bigint;
    v_line_index := v_line_index + 1;
    v_line_discount := floor(v_discount::numeric * v_line_total / v_subtotal)::bigint;
    if v_line_index <= v_discount_remainder then
      v_line_discount := v_line_discount + 1;
    end if;
    v_net_line_total := v_line_total - v_line_discount;
    v_line_tax := round((v_net_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;
    v_line_id := gen_random_uuid();

    insert into public.sale_lines (
      id, organization_id, sale_id, product_id, sku_snapshot, name_snapshot,
      tax_rate_snapshot, quantity, unit_price_minor, discount_minor,
      tax_minor, line_total_minor, metadata
    ) values (
      v_line_id, v_org, v_sale_id, v_product.id, v_product.sku, v_product.name,
      v_product.tax_bps / 10000.0, v_qty, v_product.unit_price_minor, v_line_discount,
      v_line_tax, v_net_line_total, '{}'::jsonb
    );

    insert into public.stock_movements (
      organization_id, warehouse_id, product_id, movement_type, quantity_delta,
      currency, source_type, source_id, idempotency_key, actor_uid, occurred_at
    ) values (
      v_org, v_warehouse, v_product.id, 'sale', -v_qty,
      'DZD', 'pos_sale', v_sale_id, v_key || ':stock:' || v_product.id::text,
      v_uid, now()
    );

    update public.stock_balances
    set quantity_on_hand = quantity_on_hand - v_qty, updated_at = now()
    where organization_id = v_org and warehouse_id = v_warehouse
      and product_id = v_product.id and variant_id is null;

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'id', v_line_id, 'product_id', v_product.id, 'sku', v_product.sku,
      'name', v_product.name, 'quantity', v_qty,
      'unit_price_minor', v_product.unit_price_minor,
      'line_total_minor', v_net_line_total, 'gross_total_minor', v_line_total,
      'discount_minor', v_line_discount, 'tax_minor', v_line_tax
    ));
  end loop;

  insert into public.payments (
    organization_id, sale_id, payment_method, status, currency,
    amount_minor, idempotency_key, received_by, paid_at
  ) values (
    v_org, v_sale_id, v_method, 'captured', 'DZD',
    v_total, v_key || ':payment', v_uid, now()
  );

  insert into public.cloud_outbox (
    organization_id, store_id, actor_uid, entity_type, entity_id,
    operation, payload_version, payload, payload_hash, aggregate_version,
    status, attempt_count, next_retry_at, acked_at
  ) values (
    v_org, v_store, v_uid, 'sale', v_sale_id,
    'sale.finalized', 1,
    jsonb_build_object('sale_id',v_sale_id,'sale_number',v_sale_number,'idempotency_key',v_key),
    v_payload_hash, 1, 'acked', 1, now(), now()
  );

  insert into public.audit_logs (
    organization_id, store_id, actor_uid, action, entity_type, entity_id,
    after_data
  ) values (
    v_org, v_store, v_uid, 'sale.finalized', 'sale', v_sale_id,
    jsonb_build_object('sale_number',v_sale_number,'total_minor',v_total,'currency','DZD')
  );

  insert into public.mutation_receipts (
    organization_id, idempotency_key, payload_hash, entity_type, entity_id, result
  ) values (
    v_org, v_key, v_payload_hash, 'sale', v_sale_id,
    jsonb_build_object('sale_id',v_sale_id,'sale_number',v_sale_number,'total_minor',v_total)
  );

  return jsonb_build_object(
    'replayed', false, 'sale_id', v_sale_id, 'sale_number', v_sale_number,
    'status', 'completed', 'currency', 'DZD',
    'subtotal_minor', v_subtotal, 'discount_minor', v_discount,
    'tax_minor', v_tax, 'total_minor', v_total,
    'amount_tendered_minor', v_tendered, 'change_due_minor', v_change,
    'payment_method', v_method, 'idempotency_key', v_key, 'lines', v_lines,
    'finalized_at', now()
  );
end;
$function$;


create or replace function public.pos_start_stock_count(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_warehouse uuid := nullif(p_request->>'warehouse_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_hash text;
  v_notes text := nullif(trim(coalesce(p_request->>'notes','')),'');
  v_member public.organization_members%rowtype;
  v_count public.stock_counts%rowtype;
  v_count_id uuid;
  v_count_number text;
  v_line_count integer;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if jsonb_typeof(p_request) <> 'object'
     or v_org is null or v_warehouse is null
     or v_key is null or length(v_key)<8 or length(v_key)>200
     or length(coalesce(v_notes,''))>2000 then
    raise exception 'invalid_stock_count_request' using errcode='22023';
  end if;

  if not private.is_system_owner() then
    select * into v_member from public.organization_members m
    where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active'
    for share;
    if not found or v_member.role not in ('owner','admin','manager') then
      raise exception 'stock_count_permission_denied' using errcode='42501';
    end if;
  end if;
  if not private.has_warehouse_access(v_org,v_warehouse) then
    raise exception 'warehouse_scope_denied' using errcode='42501';
  end if;

  -- Exclusive lock waits for all in-flight movements and blocks new ones until the snapshot commits.
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_warehouse::text, 11));
  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_key, 12));

  select * into v_count from public.stock_counts
  where organization_id=v_org and idempotency_key=v_key
  for update;
  if found then
    if v_count.payload_hash is distinct from v_hash then
      raise exception 'idempotency_key_payload_conflict' using errcode='23505';
    end if;
    return jsonb_build_object(
      'stock_count_id',v_count.id,'count_number',v_count.count_number,
      'status',v_count.status,'replayed',true
    );
  end if;

  if exists (
    select 1 from public.stock_counts c
    where c.organization_id=v_org and c.warehouse_id=v_warehouse and c.status='in_progress'
  ) then
    raise exception 'stock_count_already_in_progress' using errcode='55006';
  end if;

  v_count_id := gen_random_uuid();
  v_count_number := 'SC-' || to_char(now() at time zone 'Africa/Algiers','YYYYMMDD')
                    || '-' || upper(substr(replace(v_count_id::text,'-',''),1,8));

  insert into public.stock_counts(
    id,organization_id,warehouse_id,count_number,status,started_by,started_at,
    idempotency_key,payload_hash,notes,snapshot_at
  ) values (
    v_count_id,v_org,v_warehouse,v_count_number,'in_progress',v_uid,now(),
    v_key,v_hash,v_notes,now()
  );

  insert into public.stock_count_lines(
    organization_id,stock_count_id,product_id,variant_id,expected_quantity,
    product_sku_snapshot,product_name_snapshot,unit_snapshot
  )
  select
    p.organization_id,v_count_id,p.id,null,
    coalesce((
      select sum(sm.quantity_delta) from public.stock_movements sm
      where sm.organization_id=v_org and sm.warehouse_id=v_warehouse
        and sm.product_id=p.id and sm.variant_id is null
    ),0),
    p.sku,p.name,p.unit
  from public.products p
  where p.organization_id=v_org and p.track_stock and p.is_active and p.deleted_at is null
    and (
      not exists(select 1 from public.product_variants pv where pv.organization_id=v_org and pv.product_id=p.id and pv.is_active)
      or exists(select 1 from public.stock_movements sm where sm.organization_id=v_org and sm.warehouse_id=v_warehouse and sm.product_id=p.id and sm.variant_id is null)
      or exists(select 1 from public.stock_balances b where b.organization_id=v_org and b.warehouse_id=v_warehouse and b.product_id=p.id and b.variant_id is null)
    );

  insert into public.stock_count_lines(
    organization_id,stock_count_id,product_id,variant_id,expected_quantity,
    product_sku_snapshot,product_name_snapshot,variant_sku_snapshot,variant_name_snapshot,unit_snapshot
  )
  select
    p.organization_id,v_count_id,p.id,pv.id,
    coalesce((
      select sum(sm.quantity_delta) from public.stock_movements sm
      where sm.organization_id=v_org and sm.warehouse_id=v_warehouse
        and sm.product_id=p.id and sm.variant_id=pv.id
    ),0),
    p.sku,p.name,pv.sku,pv.name,pv.unit
  from public.product_variants pv
  join public.products p on p.organization_id=pv.organization_id and p.id=pv.product_id
  where pv.organization_id=v_org and p.track_stock and p.is_active and p.deleted_at is null
    and (
      pv.is_active
      or exists(select 1 from public.stock_movements sm where sm.organization_id=v_org and sm.warehouse_id=v_warehouse and sm.product_id=p.id and sm.variant_id=pv.id)
      or exists(select 1 from public.stock_balances b where b.organization_id=v_org and b.warehouse_id=v_warehouse and b.product_id=p.id and b.variant_id=pv.id)
    );

  select count(*) into v_line_count from public.stock_count_lines
  where organization_id=v_org and stock_count_id=v_count_id;
  if v_line_count=0 then raise exception 'no_stock_countable_products' using errcode='22023'; end if;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_uid,'stock_count.started','stock_count',v_count_id::text,
    jsonb_build_object('count_number',v_count_number,'warehouse_id',v_warehouse,'line_count',v_line_count));

  return jsonb_build_object(
    'stock_count_id',v_count_id,'count_number',v_count_number,
    'warehouse_id',v_warehouse,'status','in_progress','line_count',v_line_count,
    'snapshot_at',now(),'replayed',false
  );
end;
$$;

create or replace function public.pos_record_stock_count_line(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_count_id uuid := nullif(p_request->>'stock_count_id','')::uuid;
  v_line_id uuid := nullif(p_request->>'line_id','')::uuid;
  v_qty numeric := nullif(p_request->>'counted_quantity','')::numeric;
  v_note text := nullif(trim(coalesce(p_request->>'count_note','')),'');
  v_count public.stock_counts%rowtype;
  v_member public.organization_members%rowtype;
  v_line public.stock_count_lines%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_count_id is null or v_line_id is null
     or v_qty is null or v_qty<0 or v_qty>1000000000000 or length(coalesce(v_note,''))>1000 then
    raise exception 'invalid_stock_count_line' using errcode='22023';
  end if;

  select * into v_count from public.stock_counts
  where organization_id=v_org and id=v_count_id;
  if not found then raise exception 'stock_count_not_found' using errcode='P0002'; end if;
  if not private.is_system_owner() then
    select * into v_member from public.organization_members m
    where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active'
    for share;
    if not found or v_member.role not in ('owner','admin','manager') then
      raise exception 'stock_count_permission_denied' using errcode='42501';
    end if;
  end if;
  if not private.has_warehouse_access(v_org,v_count.warehouse_id) then
    raise exception 'warehouse_scope_denied' using errcode='42501';
  end if;

  select * into v_count from public.stock_counts
  where organization_id=v_org and id=v_count_id for update;
  if v_count.status<>'in_progress' then
    raise exception 'stock_count_not_open' using errcode='55000';
  end if;

  update public.stock_count_lines
  set counted_quantity=v_qty,counted_by=v_uid,counted_at=now(),count_note=v_note,updated_at=now()
  where organization_id=v_org and stock_count_id=v_count_id and id=v_line_id
  returning * into v_line;
  if not found then raise exception 'stock_count_line_not_found' using errcode='P0002'; end if;

  return jsonb_build_object(
    'line_id',v_line.id,'stock_count_id',v_count_id,
    'expected_quantity',v_line.expected_quantity,'counted_quantity',v_line.counted_quantity,
    'variance',v_line.counted_quantity-v_line.expected_quantity,
    'counted_by',v_line.counted_by,'counted_at',v_line.counted_at
  );
end;
$$;

create or replace function public.pos_finalize_stock_count(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_count_id uuid := nullif(p_request->>'stock_count_id','')::uuid;
  v_count public.stock_counts%rowtype;
  v_member public.organization_members%rowtype;
  v_line record;
  v_delta numeric;
  v_line_count integer;
  v_variance_lines integer := 0;
  v_movement_count integer := 0;
  v_total_variance numeric := 0;
  v_absolute_variance numeric := 0;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_count_id is null then raise exception 'invalid_stock_count_id' using errcode='22023'; end if;

  select * into v_count from public.stock_counts
  where organization_id=v_org and id=v_count_id;
  if not found then raise exception 'stock_count_not_found' using errcode='P0002'; end if;
  if v_count.status not in ('in_progress','completed') then
    raise exception 'stock_count_not_open' using errcode='55000';
  end if;

  if not private.is_system_owner() then
    select * into v_member from public.organization_members m
    where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active'
    for share;
    if not found or v_member.role not in ('owner','admin','manager') then
      raise exception 'stock_count_finalize_permission_denied' using errcode='42501';
    end if;
  end if;
  if not private.has_warehouse_access(v_org,v_count.warehouse_id) then
    raise exception 'warehouse_scope_denied' using errcode='42501';
  end if;
  if v_count.status='completed' then
    return coalesce(v_count.final_result,jsonb_build_object('stock_count_id',v_count_id,'status','completed'))
      || jsonb_build_object('replayed',true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_count.warehouse_id::text, 11));
  select * into v_count from public.stock_counts
  where organization_id=v_org and id=v_count_id for update;
  if v_count.status='completed' then
    return coalesce(v_count.final_result,jsonb_build_object('stock_count_id',v_count_id,'status','completed'))
      || jsonb_build_object('replayed',true);
  end if;
  if v_count.status<>'in_progress' then raise exception 'stock_count_not_open' using errcode='55000'; end if;

  if exists(select 1 from public.stock_count_lines l
    where l.organization_id=v_org and l.stock_count_id=v_count_id and l.counted_quantity is null) then
    raise exception 'stock_count_has_uncounted_lines' using errcode='23514';
  end if;

  if exists(
    select 1 from public.stock_count_lines l
    where l.organization_id=v_org and l.stock_count_id=v_count_id
      and l.expected_quantity is distinct from coalesce((
        select sum(sm.quantity_delta) from public.stock_movements sm
        where sm.organization_id=v_org and sm.warehouse_id=v_count.warehouse_id
          and sm.product_id=l.product_id and sm.variant_id is not distinct from l.variant_id
      ),0)
  ) then
    raise exception 'stock_ledger_changed_during_count' using errcode='55006';
  end if;

  select count(*) into v_line_count from public.stock_count_lines
  where organization_id=v_org and stock_count_id=v_count_id;

  for v_line in
    select l.*,p.cost_price_minor
    from public.stock_count_lines l
    join public.products p on p.organization_id=l.organization_id and p.id=l.product_id
    where l.organization_id=v_org and l.stock_count_id=v_count_id
    order by l.product_id,l.variant_id nulls first
  loop
    v_delta := v_line.counted_quantity-v_line.expected_quantity;
    v_total_variance := v_total_variance+v_delta;
    v_absolute_variance := v_absolute_variance+abs(v_delta);
    if v_delta<>0 then
      v_variance_lines := v_variance_lines+1;
      insert into public.stock_movements(
        organization_id,warehouse_id,product_id,variant_id,movement_type,quantity_delta,
        unit_cost_minor,currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
      ) values (
        v_org,v_count.warehouse_id,v_line.product_id,v_line.variant_id,'adjustment',v_delta,
        v_line.cost_price_minor,'DZD','stock_count',v_count_id,
        'stock-count:'||v_count_id::text||':'||v_line.product_id::text||':'||coalesce(v_line.variant_id::text,'base'),
        v_uid,now()
      );
      v_movement_count := v_movement_count+1;
    end if;

    insert into public.stock_balances(
      organization_id,warehouse_id,product_id,variant_id,quantity_on_hand,quantity_reserved
    ) values (
      v_org,v_count.warehouse_id,v_line.product_id,v_line.variant_id,v_line.expected_quantity,0
    ) on conflict (organization_id,warehouse_id,product_id,variant_id) do nothing;

    update public.stock_balances
    set quantity_on_hand=v_line.counted_quantity,updated_at=now()
    where organization_id=v_org and warehouse_id=v_count.warehouse_id
      and product_id=v_line.product_id and variant_id is not distinct from v_line.variant_id;
  end loop;

  v_result := jsonb_build_object(
    'stock_count_id',v_count_id,'count_number',v_count.count_number,'status','completed',
    'line_count',v_line_count,'variance_line_count',v_variance_lines,
    'movement_count',v_movement_count,'total_variance',v_total_variance,
    'absolute_variance',v_absolute_variance,'completed_at',now()
  );

  update public.stock_counts
  set status='completed',completed_by=v_uid,completed_at=now(),final_result=v_result,updated_at=now()
  where organization_id=v_org and id=v_count_id;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_uid,'stock_count.completed','stock_count',v_count_id::text,v_result);

  return v_result || jsonb_build_object('replayed',false);
end;
$$;

create or replace function public.pos_cancel_stock_count(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_count_id uuid := nullif(p_request->>'stock_count_id','')::uuid;
  v_reason text := nullif(trim(coalesce(p_request->>'reason','')),'');
  v_count public.stock_counts%rowtype;
  v_member public.organization_members%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_count_id is null or length(coalesce(v_reason,''))>1000 then
    raise exception 'invalid_stock_count_cancel_request' using errcode='22023';
  end if;

  select * into v_count from public.stock_counts
  where organization_id=v_org and id=v_count_id;
  if not found then raise exception 'stock_count_not_found' using errcode='P0002'; end if;

  if not private.is_system_owner() then
    select * into v_member from public.organization_members m
    where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active'
    for share;
    if not found or v_member.role not in ('owner','admin','manager') then
      raise exception 'stock_count_cancel_permission_denied' using errcode='42501';
    end if;
  end if;
  if not private.has_warehouse_access(v_org,v_count.warehouse_id) then
    raise exception 'warehouse_scope_denied' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_count.warehouse_id::text, 11));
  select * into v_count from public.stock_counts
  where organization_id=v_org and id=v_count_id for update;

  if v_count.status='cancelled' then
    return jsonb_build_object('stock_count_id',v_count_id,'status','cancelled','replayed',true);
  end if;
  if v_count.status='completed' then
    raise exception 'completed_stock_count_cannot_be_cancelled' using errcode='55000';
  end if;

  update public.stock_counts
  set status='cancelled',cancel_reason=v_reason,cancelled_by=v_uid,cancelled_at=now(),updated_at=now()
  where organization_id=v_org and id=v_count_id;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_uid,'stock_count.cancelled','stock_count',v_count_id::text,
    jsonb_build_object('count_number',v_count.count_number,'reason',v_reason));

  return jsonb_build_object('stock_count_id',v_count_id,'count_number',v_count.count_number,'status','cancelled','replayed',false);
end;
$$;

revoke all on function public.pos_start_stock_count(jsonb) from public,anon;
revoke all on function public.pos_record_stock_count_line(jsonb) from public,anon;
revoke all on function public.pos_finalize_stock_count(jsonb) from public,anon;
revoke all on function public.pos_cancel_stock_count(jsonb) from public,anon;
grant execute on function public.pos_start_stock_count(jsonb) to authenticated;
grant execute on function public.pos_record_stock_count_line(jsonb) to authenticated;
grant execute on function public.pos_finalize_stock_count(jsonb) to authenticated;
grant execute on function public.pos_cancel_stock_count(jsonb) to authenticated;

-- No direct table writes: every inventory count and stock ledger mutation is transactional.
revoke insert,update,delete,truncate on public.stock_counts,public.stock_count_lines from public,anon,authenticated;
revoke insert on public.stock_movements from public,anon,authenticated;
