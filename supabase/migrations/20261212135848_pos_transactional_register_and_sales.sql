-- POS transactional core: server-authoritative register session and sale finalization.
-- Additive only. Existing tables and business data are preserved.

create or replace function public.pos_open_register_session(
  p_organization_id uuid,
  p_store_id uuid,
  p_register_id uuid,
  p_opening_cash_minor bigint
) returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_member public.organization_members%rowtype;
  v_session public.register_sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_organization_id is null or p_store_id is null or p_register_id is null
     or p_opening_cash_minor is null or p_opening_cash_minor < 0 then
    raise exception 'invalid_register_session_request' using errcode = '22023';
  end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = p_organization_id
    and m.firebase_uid = v_uid
    and m.is_active = true and m.status = 'active'
  for share;

  if not found or v_member.role not in ('owner','admin','manager','cashier') then
    raise exception 'register_session_permission_denied' using errcode = '42501';
  end if;

  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id = p_organization_id
      and s.member_id = v_member.id and s.store_id = p_store_id
  ) then
    raise exception 'store_scope_denied' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.registers r
    where r.organization_id = p_organization_id
      and r.id = p_register_id and r.store_id = p_store_id
      and r.status = 'active'
  ) then
    raise exception 'register_not_found_or_inactive' using errcode = 'P0002';
  end if;

  insert into public.register_sessions (
    organization_id, store_id, register_id, opened_by, status,
    currency, opening_cash_minor, opened_at
  ) values (
    p_organization_id, p_store_id, p_register_id, v_uid, 'open',
    'DZD', p_opening_cash_minor, now()
  )
  returning * into v_session;

  return jsonb_build_object(
    'id', v_session.id,
    'organization_id', v_session.organization_id,
    'store_id', v_session.store_id,
    'register_id', v_session.register_id,
    'opened_by', v_session.opened_by,
    'opening_cash_minor', v_session.opening_cash_minor,
    'status', v_session.status,
    'opened_at', v_session.opened_at
  );
exception
  when unique_violation then
    raise exception 'register_already_has_open_session' using errcode = '23505';
end;
$$;

create or replace function public.pos_close_register_session(
  p_organization_id uuid,
  p_session_id uuid,
  p_closing_cash_minor bigint
) returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_member public.organization_members%rowtype;
  v_session public.register_sessions%rowtype;
  v_expected bigint;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_closing_cash_minor is null or p_closing_cash_minor < 0 then
    raise exception 'invalid_closing_cash' using errcode = '22023';
  end if;

  select * into v_session
  from public.register_sessions
  where organization_id = p_organization_id and id = p_session_id
  for update;
  if not found or v_session.status <> 'open' then
    raise exception 'open_register_session_not_found' using errcode = 'P0002';
  end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = p_organization_id
    and m.firebase_uid = v_uid and m.is_active = true and m.status = 'active'
  for share;

  if not found or v_member.role not in ('owner','admin','manager','cashier') then
    raise exception 'register_session_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id = p_organization_id
      and s.member_id = v_member.id and s.store_id = v_session.store_id
  ) then
    raise exception 'store_scope_denied' using errcode = '42501';
  end if;

  select v_session.opening_cash_minor + coalesce(sum(p.amount_minor),0)
    into v_expected
  from public.payments p
  join public.sales s on s.organization_id = p.organization_id and s.id = p.sale_id
  where p.organization_id = p_organization_id
    and s.register_session_id = p_session_id
    and p.payment_method = 'cash' and p.status = 'captured';

  update public.register_sessions
  set status = 'closed',
      closing_cash_minor = p_closing_cash_minor,
      expected_cash_minor = v_expected,
      closed_by = v_uid,
      closed_at = now(),
      updated_at = now()
  where organization_id = p_organization_id and id = p_session_id
  returning * into v_session;

  return jsonb_build_object(
    'id', v_session.id,
    'status', v_session.status,
    'opening_cash_minor', v_session.opening_cash_minor,
    'closing_cash_minor', v_session.closing_cash_minor,
    'expected_cash_minor', v_session.expected_cash_minor,
    'variance_minor', v_session.closing_cash_minor - v_session.expected_cash_minor,
    'closed_at', v_session.closed_at
  );
end;
$$;

create or replace function public.pos_finalize_sale(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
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
    v_line_tax := round((v_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;
    v_subtotal := v_subtotal + v_line_total;
    v_tax := v_tax + v_line_tax;
    v_line_count := v_line_count + 1;
  end loop;

  v_max_discount := floor(v_subtotal * v_member.max_discount_bps / 10000.0)::bigint;
  if v_discount > v_max_discount or v_discount >= v_subtotal then
    raise exception 'discount_limit_exceeded' using errcode = '42501';
  end if;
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
    v_line_tax := round((v_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;
    v_line_id := gen_random_uuid();

    insert into public.sale_lines (
      id, organization_id, sale_id, product_id, sku_snapshot, name_snapshot,
      tax_rate_snapshot, quantity, unit_price_minor, discount_minor,
      tax_minor, line_total_minor, metadata
    ) values (
      v_line_id, v_org, v_sale_id, v_product.id, v_product.sku, v_product.name,
      v_product.tax_bps / 10000.0, v_qty, v_product.unit_price_minor, 0,
      v_line_tax, v_line_total, '{}'::jsonb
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
      'line_total_minor', v_line_total, 'tax_minor', v_line_tax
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
$$;

revoke all on function public.pos_open_register_session(uuid,uuid,uuid,bigint) from public, anon;
revoke all on function public.pos_close_register_session(uuid,uuid,bigint) from public, anon;
revoke all on function public.pos_finalize_sale(jsonb) from public, anon;
grant execute on function public.pos_open_register_session(uuid,uuid,uuid,bigint) to authenticated;
grant execute on function public.pos_close_register_session(uuid,uuid,bigint) to authenticated;
grant execute on function public.pos_finalize_sale(jsonb) to authenticated;
