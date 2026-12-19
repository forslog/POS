-- Reconcilable mixed payment split (cash_amount_minor + card_amount_minor = total_minor)
-- Preserves all existing discount, VAT, stock-count lock, immutability, and idempotency invariants.
-- Legacy callers omitting cash_amount_minor / card_amount_minor keep existing behavior.
create or replace function public.pos_finalize_sale_v1_internal(p_request jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_register uuid := nullif(p_request->>'register_id','')::uuid;
  v_warehouse uuid := nullif(p_request->>'warehouse_id','')::uuid;
  v_session_id uuid := nullif(p_request->>'register_session_id','')::uuid;
  v_key text := nullif(pg_catalog.btrim(p_request->>'idempotency_key'),'');
  v_method text := coalesce(p_request->>'payment_method','');
  v_discount bigint := coalesce((p_request->>'discount_minor')::bigint,0);
  v_tendered bigint := coalesce((p_request->>'amount_tendered_minor')::bigint,0);
  v_has_mixed_split boolean := false;
  v_cash_part bigint := null;
  v_card_part bigint := null;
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
  v_snapshot jsonb;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if v_org is null or v_store is null or v_register is null or v_warehouse is null
     or v_session_id is null or v_key is null or pg_catalog.length(v_key) < 8 or pg_catalog.length(v_key) > 200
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

  if v_method = 'mixed' and (p_request ? 'cash_amount_minor' or p_request ? 'card_amount_minor') then
    if not (p_request ? 'cash_amount_minor' and p_request ? 'card_amount_minor') then
      raise exception 'invalid_mixed_payment_split' using errcode = '22023';
    end if;
    if jsonb_typeof(p_request->'cash_amount_minor') <> 'number'
       or jsonb_typeof(p_request->'card_amount_minor') <> 'number'
       or (p_request->>'cash_amount_minor') !~ '^[0-9]+$'
       or (p_request->>'card_amount_minor') !~ '^[0-9]+$' then
      raise exception 'invalid_mixed_payment_split' using errcode = '22023';
    end if;
    v_cash_part := (p_request->>'cash_amount_minor')::bigint;
    v_card_part := (p_request->>'card_amount_minor')::bigint;
    v_has_mixed_split := true;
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

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_org::text || ':' || v_key, 0));

  select * into v_existing from public.sales
  where organization_id = v_org and idempotency_key = v_key;
  if found then
    v_payload_hash := pg_catalog.md5((p_request - 'client_sale_id' - 'created_at')::text);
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
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended(v_org::text || ':' || v_warehouse::text, 11));

  v_payload_hash := pg_catalog.md5((p_request - 'client_sale_id' - 'created_at')::text);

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

    v_line_total := pg_catalog.round(v_product.unit_price_minor * v_qty)::bigint;
    v_subtotal := v_subtotal + v_line_total;
    v_line_count := v_line_count + 1;
  end loop;

  v_max_discount := pg_catalog.floor(v_subtotal * v_member.max_discount_bps / 10000.0)::bigint;
  if v_discount > v_max_discount or v_discount >= v_subtotal then
    raise exception 'discount_limit_exceeded' using errcode = '42501';
  end if;
  select v_discount - coalesce(sum(pg_catalog.floor(v_discount::numeric * line_total / v_subtotal)), 0)::bigint
    into v_discount_remainder
  from (
    select pg_catalog.round(p.unit_price_minor * (item.value->>'quantity')::numeric)::bigint as line_total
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
    v_line_total := pg_catalog.round(v_product.unit_price_minor * v_qty)::bigint;
    v_line_index := v_line_index + 1;
    v_line_discount := pg_catalog.floor(v_discount::numeric * v_line_total / v_subtotal)::bigint;
    if v_line_index <= v_discount_remainder then
      v_line_discount := v_line_discount + 1;
    end if;
    v_net_line_total := v_line_total - v_line_discount;
    v_line_tax := pg_catalog.round((v_net_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;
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
  if v_has_mixed_split and (v_cash_part < 0 or v_card_part < 0 or v_cash_part + v_card_part <> v_total) then
    raise exception 'invalid_mixed_payment_split' using errcode = '22023';
  end if;
  if v_method = 'cash' then v_change := v_tendered - v_total; end if;

  v_sale_id := pg_catalog.gen_random_uuid();
  v_sale_number := 'POS-' || pg_catalog.to_char(pg_catalog.now() at time zone 'Africa/Algiers','YYYYMMDD') || '-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(v_sale_id::text,'-',''),1,8));

  v_snapshot := jsonb_build_object(
    'name', coalesce(p_request->>'customer_name',''),
    'amount_tendered_minor', v_tendered,
    'change_due_minor', v_change,
    'payment_method', v_method
  );
  if v_has_mixed_split then
    v_snapshot := v_snapshot || jsonb_build_object(
      'cash_amount_minor', v_cash_part,
      'card_amount_minor', v_card_part
    );
  end if;

  insert into public.sales (
    id, organization_id, store_id, register_id, register_session_id,
    sale_number, status, channel, currency, subtotal_minor, discount_minor,
    tax_minor, total_minor, customer_snapshot, notes, idempotency_key,
    created_by, finalized_at
  ) values (
    v_sale_id, v_org, v_store, v_register, v_session_id,
    v_sale_number, 'completed', 'pos', 'DZD', v_subtotal, v_discount,
    v_tax, v_total,
    v_snapshot,
    'pos-payload:' || v_payload_hash, v_key, v_uid, pg_catalog.now()
  );

  for v_item in
    select value from jsonb_array_elements(p_request->'items')
    order by (value->>'product_id')::uuid
  loop
    v_qty := (v_item->>'quantity')::numeric;
    select * into v_product from public.products
    where organization_id = v_org and id = (v_item->>'product_id')::uuid;
    v_line_total := pg_catalog.round(v_product.unit_price_minor * v_qty)::bigint;
    v_line_index := v_line_index + 1;
    v_line_discount := pg_catalog.floor(v_discount::numeric * v_line_total / v_subtotal)::bigint;
    if v_line_index <= v_discount_remainder then
      v_line_discount := v_line_discount + 1;
    end if;
    v_net_line_total := v_line_total - v_line_discount;
    v_line_tax := pg_catalog.round((v_net_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;
    v_line_id := pg_catalog.gen_random_uuid();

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
      v_uid, pg_catalog.now()
    );

    update public.stock_balances
    set quantity_on_hand = quantity_on_hand - v_qty, updated_at = pg_catalog.now()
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

  if v_has_mixed_split then
    if v_cash_part > 0 then
      insert into public.payments (
        organization_id, sale_id, payment_method, status, currency,
        amount_minor, idempotency_key, received_by, paid_at
      ) values (
        v_org, v_sale_id, 'cash', 'captured', 'DZD',
        v_cash_part, v_key || ':payment:cash', v_uid, pg_catalog.now()
      );
    end if;
    if v_card_part > 0 then
      insert into public.payments (
        organization_id, sale_id, payment_method, status, currency,
        amount_minor, idempotency_key, received_by, paid_at
      ) values (
        v_org, v_sale_id, 'card', 'captured', 'DZD',
        v_card_part, v_key || ':payment:card', v_uid, pg_catalog.now()
      );
    end if;
  else
    insert into public.payments (
      organization_id, sale_id, payment_method, status, currency,
      amount_minor, idempotency_key, received_by, paid_at
    ) values (
      v_org, v_sale_id, v_method, 'captured', 'DZD',
      v_total, v_key || ':payment', v_uid, pg_catalog.now()
    );
  end if;

  insert into public.cloud_outbox (
    organization_id, store_id, actor_uid, entity_type, entity_id,
    operation, payload_version, payload, payload_hash, aggregate_version,
    status, attempt_count, next_retry_at, acked_at
  ) values (
    v_org, v_store, v_uid, 'sale', v_sale_id,
    'sale.finalized', 1,
    jsonb_build_object('sale_id',v_sale_id,'sale_number',v_sale_number,'idempotency_key',v_key),
    v_payload_hash, 1, 'acked', 1, pg_catalog.now(), pg_catalog.now()
  );

  insert into public.audit_logs (
    organization_id, store_id, actor_uid, action, entity_type, entity_id,
    after_data
  ) values (
    v_org, v_store, v_uid, 'sale.finalized', 'sale', v_sale_id,
    jsonb_build_object('sale_number',v_sale_number,'total_minor',v_total,'currency','DZD')
      || case when v_has_mixed_split then jsonb_build_object('cash_amount_minor',v_cash_part,'card_amount_minor',v_card_part) else '{}'::jsonb end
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
    'finalized_at', pg_catalog.now()
  ) || case when v_has_mixed_split then jsonb_build_object('cash_amount_minor',v_cash_part,'card_amount_minor',v_card_part) else '{}'::jsonb end;
end;
$function$;

revoke all on function public.pos_finalize_sale_v1_internal(jsonb) from public, anon, authenticated;
