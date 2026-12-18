-- Optional customer invoice flag ("facture") on web orders:
-- When requires_invoice = false (default), VAT is 0 and total = subtotal + delivery fee.
-- When requires_invoice = true, server computes exclusive VAT from products.tax_bps and adds it to total_minor.

alter table public.web_orders
  add column if not exists requires_invoice boolean not null default false;

comment on column public.web_orders.requires_invoice is
  'True when customer requested an invoice on checkout; adds VAT computed from product tax_bps to total_minor.';

CREATE OR REPLACE FUNCTION public.pos_create_web_order(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store_id uuid := nullif(p_request->>'store_id','')::uuid;
  v_key text := 'web:' || coalesce(nullif(trim(p_request->>'idempotency_key'),''),'');
  v_tracking_token text := nullif(trim(p_request->>'tracking_token'),'');
  v_tracking_hash text;
  v_hash text;
  v_name text := nullif(trim(p_request->>'customer_name'),'');
  v_email text := nullif(lower(trim(coalesce(auth.jwt()->>'email', p_request->>'customer_email'))),'');
  v_phone text := nullif(trim(p_request->>'customer_phone'),'');
  v_wilaya text := nullif(trim(p_request->>'wilaya'),'');
  v_commune text := nullif(trim(p_request->>'commune'),'');
  v_address text := nullif(trim(p_request->>'address_line'),'');
  v_landmark text := nullif(trim(p_request->>'landmark'),'');
  v_requires_invoice boolean := coalesce((p_request->>'requires_invoice')::boolean, false);
  v_store public.stores%rowtype;
  v_org_row public.organizations%rowtype;
  v_warehouse_id uuid;
  v_zone public.delivery_zones%rowtype;
  v_customer public.customers%rowtype;
  v_receipt public.mutation_receipts%rowtype;
  v_product public.products%rowtype;
  v_item jsonb;
  v_product_id uuid;
  v_qty numeric;
  v_balance numeric;
  v_line_total bigint;
  v_line_tax bigint;
  v_subtotal bigint := 0;
  v_tax bigint := 0;
  v_total bigint;
  v_delivery_fee bigint := 0;
  v_delivery_otp text;
  v_otp_bytes bytea;
  v_order_id uuid := gen_random_uuid();
  v_order_number text;
  v_line_count integer := 0;
  v_result jsonb;
  v_demo_batch_id uuid := nullif(current_setting('app.demo_checkout_batch_id', true), '')::uuid;
  v_demo_org_id uuid := nullif(current_setting('app.populate_org_id', true), '')::uuid;
begin
  if v_uid is null then
    raise exception 'customer_authentication_required' using errcode = '28000';
  end if;
  if p_request ? 'requires_invoice' and jsonb_typeof(p_request->'requires_invoice') <> 'boolean' then
    raise exception 'invalid_web_order_request' using errcode = '22023';
  end if;
  if v_org is null or v_store_id is null or length(v_key) < 12 or length(v_key) > 160
     or v_tracking_token is null or length(v_tracking_token) < 40 or length(v_tracking_token) > 128
     or v_name is null or length(v_name) > 160
     or v_phone is null or length(v_phone) > 40
     or v_wilaya is null or length(v_wilaya) > 100
     or v_commune is null or length(v_commune) > 120
     or v_address is null or length(v_address) > 500
     or jsonb_typeof(p_request->'items') <> 'array'
     or jsonb_array_length(p_request->'items') = 0
     or jsonb_array_length(p_request->'items') > 100 then
    raise exception 'invalid_web_order_request' using errcode = '22023';
  end if;
  if p_request->>'fulfillment_mode' is distinct from 'home_delivery' then
    raise exception 'unsupported_fulfillment_mode' using errcode = '22023';
  end if;

  select * into v_org_row
  from public.organizations o
  where o.id = v_org and o.status = 'active' and o.deleted_at is null;
  if not found then raise exception 'public_storefront_unavailable' using errcode = 'P0002'; end if;

  if v_org_row.public_storefront_enabled is not true then
    raise exception 'public_storefront_unavailable' using errcode = 'P0002';
  end if;

  select * into v_store
  from public.stores s
  where s.organization_id = v_org and s.id = v_store_id
    and s.status = 'active' and s.deleted_at is null
  for share;
  if not found then raise exception 'storefront_store_unavailable' using errcode = 'P0002'; end if;

  v_hash := md5((p_request - 'idempotency_key')::text);
  v_tracking_hash := encode(extensions.digest(v_tracking_token, 'sha256'), 'hex');
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_uid || ':' || v_key, 19));
  select * into v_receipt
  from public.mutation_receipts r
  where r.organization_id = v_org and r.idempotency_key = v_key
  for update;
  if found then
    if v_receipt.payload_hash is distinct from v_hash then
      raise exception 'idempotency_key_payload_conflict' using errcode = '23505';
    end if;
    if not exists (select 1 from public.web_orders o where o.organization_id=v_org and o.id=v_receipt.entity_id and o.tracking_token_hash=v_tracking_hash) then
      raise exception 'tracking_token_mismatch' using errcode = '22023';
    end if;
    if not (coalesce(v_receipt.result,'{}'::jsonb) ? 'delivery_otp') then
      v_order_id := v_receipt.entity_id;
      v_otp_bytes := extensions.gen_random_bytes(4);
      v_delivery_otp := lpad((
        (get_byte(v_otp_bytes,0)::bigint * 16777216
         + get_byte(v_otp_bytes,1)::bigint * 65536
         + get_byte(v_otp_bytes,2)::bigint * 256
         + get_byte(v_otp_bytes,3)::bigint) % 10000
      )::text,4,'0');
      insert into private.web_order_delivery_secrets(organization_id,order_id,otp_hash)
      values (v_org,v_order_id,encode(extensions.digest(v_delivery_otp,'sha256'),'hex'))
      on conflict (organization_id,order_id) do update
      set otp_hash=excluded.otp_hash,otp_attempt_count=0,locked_until=null;
      v_receipt.result := coalesce(v_receipt.result,'{}'::jsonb) || jsonb_build_object('delivery_otp',v_delivery_otp);
      update public.mutation_receipts
      set result=v_receipt.result
      where organization_id=v_org and idempotency_key=v_key;
    end if;
    return v_receipt.result || jsonb_build_object('tracking_token',v_tracking_token,'replayed', true);
  end if;

  select * into v_zone
  from public.delivery_zones z
  where z.organization_id = v_org
    and z.is_active = true
    and z.country_code = v_org_row.country_code
    and lower(z.regions[1]) = lower(v_wilaya)
    and (z.regions[2] is null or lower(z.regions[2]) = lower(v_commune))
  order by cardinality(z.regions) desc, z.price_minor asc
  limit 1
  for share;
  if not found then raise exception 'delivery_zone_unavailable' using errcode = '22023'; end if;

  select w.id into v_warehouse_id
  from public.warehouses w
  where w.organization_id = v_org and w.store_id = v_store_id and w.status = 'active'
  order by w.is_default desc, w.created_at asc
  limit 1
  for share;
  if v_warehouse_id is null then raise exception 'store_warehouse_unavailable' using errcode = 'P0002'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_uid, 23));
  select * into v_customer
  from public.customers c
  where c.organization_id = v_org and c.firebase_uid = v_uid and c.is_active = true
  order by c.created_at
  limit 1
  for update;
  if not found then
    insert into public.customers (
      organization_id, firebase_uid, full_name, email, phone, is_active
    ) values (v_org, v_uid, v_name, v_email, v_phone, true)
    returning * into v_customer;
  else
    update public.customers
    set full_name = v_name, email = coalesce(v_email, email), phone = v_phone, updated_at = now()
    where organization_id = v_org and id = v_customer.id
    returning * into v_customer;
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_request->'items') x
    group by x->>'product_id'
    having count(*) > 1
  ) then
    raise exception 'duplicate_web_order_product' using errcode = '22023';
  end if;

  for v_item in
    select value from jsonb_array_elements(p_request->'items')
    order by (value->>'product_id')
  loop
    if nullif(v_item->>'product_id','') is null or nullif(v_item->>'quantity','') is null then
      raise exception 'invalid_web_order_line' using errcode = '22023';
    end if;
    v_product_id := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    if v_qty <= 0 or v_qty > 100000 then
      raise exception 'invalid_web_order_quantity' using errcode = '22023';
    end if;

    select * into v_product
    from public.products p
    where p.organization_id = v_org and p.id = v_product_id
      and p.is_public = true and p.is_active = true and p.deleted_at is null
    for share;
    if not found then raise exception 'public_product_unavailable:%', v_product_id using errcode = 'P0002'; end if;

    if v_product.is_demo or v_product.demo_population_batch_id is not null then
      if not v_product.is_demo
         or v_demo_batch_id is null
         or v_demo_org_id is distinct from v_org
         or v_product.demo_population_batch_id is distinct from v_demo_batch_id
         or not exists (
           select 1 from public.organizations o
           where o.id = v_org and o.status = 'active' and o.deleted_at is null
             and o.public_storefront_enabled = true and o.demo_checkout_enabled = true
         )
         or not exists (
           select 1 from public.demo_population_batches b
           where b.organization_id = v_org and b.id = v_demo_batch_id
             and b.store_id = v_store_id and b.status in ('active','partial')
         ) then
        raise exception 'demo_checkout_not_authorized' using errcode = '42501';
      end if;
    elsif v_demo_batch_id is not null then
      raise exception 'demo_checkout_mixed_or_non_demo_product' using errcode = '42501';
    end if;

    insert into public.stock_balances (
      organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved
    ) values (v_org, v_warehouse_id, v_product_id, 0, 0)
    on conflict (organization_id, warehouse_id, product_id, variant_id) do nothing;

    select b.quantity_on_hand - b.quantity_reserved into v_balance
    from public.stock_balances b
    where b.organization_id = v_org and b.warehouse_id = v_warehouse_id
      and b.product_id = v_product_id and b.variant_id is null
    for update;

    if v_product.track_stock and not v_product.allow_negative_stock and v_balance < v_qty then
      raise exception 'insufficient_stock:%:%', v_product.name, v_balance using errcode = '23514';
    end if;

    v_line_total := round(v_product.unit_price_minor * v_qty)::bigint;
    if v_requires_invoice then
      v_line_tax := round((v_line_total::numeric * least(10000, greatest(0, v_product.tax_bps))) / 10000)::bigint;
    else
      v_line_tax := 0;
    end if;
    v_subtotal := v_subtotal + v_line_total;
    v_tax := v_tax + v_line_tax;
    v_line_count := v_line_count + 1;
  end loop;

  if v_subtotal < v_zone.min_order_minor then
    raise exception 'delivery_zone_minimum_order_not_met' using errcode = '22023';
  end if;
  v_delivery_fee := case
    when v_zone.free_threshold_minor is not null and v_subtotal >= v_zone.free_threshold_minor then 0
    else v_zone.price_minor
  end;
  v_total := v_subtotal + v_tax + v_delivery_fee;
  v_order_number := 'WEB-' || to_char(now() at time zone 'Africa/Algiers','YYYYMMDD') || '-' || upper(substr(replace(v_order_id::text,'-',''),1,8));
  v_otp_bytes := extensions.gen_random_bytes(4);
  v_delivery_otp := lpad((
    (get_byte(v_otp_bytes,0)::bigint * 16777216
     + get_byte(v_otp_bytes,1)::bigint * 65536
     + get_byte(v_otp_bytes,2)::bigint * 256
     + get_byte(v_otp_bytes,3)::bigint) % 10000
  )::text,4,'0');

  insert into public.web_orders (
    id, organization_id, store_id, customer_id, order_number, status, currency,
    subtotal_minor, shipping_minor, delivery_fee_minor, discount_minor, tax_minor, requires_invoice, total_minor,
    customer_snapshot, shipping_snapshot, idempotency_key, customer_uid,
    fulfillment_mode, delivery_status, payment_status, address_snapshot, tracking_token_hash
  ) values (
    v_order_id, v_org, v_store_id, v_customer.id, v_order_number, 'placed', v_org_row.currency,
    v_subtotal, v_delivery_fee, v_delivery_fee, 0, v_tax, v_requires_invoice, v_total,
    jsonb_build_object('name',v_name,'email',v_email,'phone',v_phone),
    jsonb_build_object('zone_id',v_zone.id,'zone_name',v_zone.name,'fee_minor',v_delivery_fee,'fulfillment_mode','home_delivery','requires_invoice',v_requires_invoice),
    v_key, v_uid, 'home_delivery', 'not_scheduled', 'pending_collection',
    jsonb_build_object('recipient_name',v_name,'phone',v_phone,'wilaya',v_wilaya,'commune',v_commune,'address_line',v_address,'landmark',v_landmark,'country_code',v_org_row.country_code),
    v_tracking_hash
  );

  insert into private.web_order_delivery_secrets(organization_id,order_id,otp_hash)
  values (v_org,v_order_id,encode(extensions.digest(v_delivery_otp,'sha256'),'hex'));

  for v_item in
    select value from jsonb_array_elements(p_request->'items')
    order by (value->>'product_id')
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'quantity')::numeric;
    select * into v_product from public.products p
    where p.organization_id = v_org and p.id = v_product_id;

    v_line_total := round(v_product.unit_price_minor * v_qty)::bigint;
    if v_requires_invoice then
      v_line_tax := round((v_line_total::numeric * least(10000, greatest(0, v_product.tax_bps))) / 10000)::bigint;
    else
      v_line_tax := 0;
    end if;

    insert into public.web_order_lines (
      organization_id, order_id, product_id, name_snapshot, sku_snapshot,
      quantity, unit_price_minor, tax_minor, line_total_minor
    ) values (
      v_org, v_order_id, v_product.id, v_product.name, v_product.sku,
      v_qty, v_product.unit_price_minor, v_line_tax, v_line_total
    );

    insert into public.stock_movements (
      organization_id, warehouse_id, product_id, movement_type, quantity_delta,
      currency, source_type, source_id, idempotency_key, actor_uid, occurred_at
    ) values (
      v_org, v_warehouse_id, v_product.id, 'sale', -v_qty,
      v_org_row.currency, 'web_order', v_order_id, v_key || ':stock:' || v_product.id::text,
      v_uid, now()
    );

    update public.stock_balances
    set quantity_on_hand = quantity_on_hand - v_qty, updated_at = now()
    where organization_id = v_org and warehouse_id = v_warehouse_id
      and product_id = v_product.id and variant_id is null;
  end loop;

  insert into public.audit_logs (
    organization_id, store_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    v_org, v_store_id, v_uid, 'web_order.placed', 'web_order', v_order_id,
    jsonb_build_object('order_number',v_order_number,'total_minor',v_total,'tax_minor',v_tax,'requires_invoice',v_requires_invoice,'currency',v_org_row.currency,'line_count',v_line_count)
  );

  v_result := jsonb_build_object(
    'order_id',v_order_id,'order_number',v_order_number,'status','placed',
    'delivery_status','not_scheduled','payment_status','pending_collection',
    'currency',v_org_row.currency,'subtotal_minor',v_subtotal,
    'shipping_minor',v_delivery_fee,'tax_minor',v_tax,'requires_invoice',v_requires_invoice,'total_minor',v_total,'delivery_otp',v_delivery_otp,
    'idempotency_key',v_key
  );

  insert into public.mutation_receipts (
    organization_id, idempotency_key, payload_hash, entity_type, entity_id, result
  ) values (v_org, v_key, v_hash, 'web_order', v_order_id, v_result);

  return v_result || jsonb_build_object('tracking_token',v_tracking_token,'replayed',false);
end;
$function$
;

create or replace function public.pos_list_my_web_orders()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'status', o.status,
    'delivery_status', o.delivery_status,
    'payment_status', o.payment_status,
    'currency', o.currency,
    'subtotal_minor', o.subtotal_minor,
    'shipping_minor', o.shipping_minor,
    'discount_minor', o.discount_minor,
    'tax_minor', o.tax_minor,
    'requires_invoice', o.requires_invoice,
    'total_minor', o.total_minor,
    'created_at', o.created_at,
    'shipping_snapshot', o.shipping_snapshot,
    'address_snapshot', o.address_snapshot,
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', l.name_snapshot,
        'sku', l.sku_snapshot,
        'quantity', l.quantity,
        'unit_price_minor', l.unit_price_minor,
        'tax_minor', l.tax_minor,
        'line_total_minor', l.line_total_minor
      ) order by l.created_at), '[]'::jsonb)
      from public.web_order_lines l
      where l.organization_id = o.organization_id and l.order_id = o.id
    ),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'event_type', e.event_type,
        'order_status', e.order_status,
        'delivery_status', e.delivery_status,
        'description', e.description,
        'location_label', e.location_label,
        'occurred_at', e.occurred_at
      ) order by e.occurred_at), '[]'::jsonb)
      from public.web_order_tracking_events e
      where e.organization_id = o.organization_id and e.order_id = o.id
        and e.is_customer_visible = true
    )
  ) order by o.created_at desc), '[]'::jsonb)
  into v_result
  from public.web_orders o
  where o.customer_uid = v_uid;

  return v_result;
end;
$$;

revoke all on function public.pos_create_web_order(jsonb) from public, anon, authenticated;
grant execute on function public.pos_create_web_order(jsonb) to authenticated;
revoke all on function public.pos_list_my_web_orders() from public, anon, authenticated;
grant execute on function public.pos_list_my_web_orders() to authenticated;
