-- COD collection, private delivery OTPs, proof storage and courier cash reconciliation.
create table private.web_order_delivery_secrets (
  organization_id uuid not null,
  order_id uuid not null,
  otp_hash text not null,
  otp_attempt_count integer not null default 0 check (otp_attempt_count >= 0),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (organization_id,order_id),
  foreign key (organization_id,order_id) references public.web_orders(organization_id,id) on delete cascade
);
revoke all on table private.web_order_delivery_secrets from public,anon,authenticated;

alter table public.web_orders
  add column cod_collected_minor bigint not null default 0;
alter table public.web_orders
  add constraint web_orders_cod_collected_minor_check check (cod_collected_minor >= 0 and cod_collected_minor <= total_minor);

create table public.courier_reconciliations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  store_id uuid not null,
  courier_uid text not null,
  expected_minor bigint not null check (expected_minor > 0),
  handed_over_minor bigint not null check (handed_over_minor >= 0),
  variance_minor bigint not null,
  justification text,
  verified_by_uid text not null,
  collection_ids uuid[] not null,
  idempotency_key text not null,
  payload_hash text not null,
  created_at timestamptz not null default now(),
  unique (organization_id,idempotency_key),
  foreign key (organization_id,store_id) references public.stores(organization_id,id)
);

alter table public.cod_collections
  add column store_id uuid,
  add column device_id text not null default 'legacy',
  add column payload_hash text not null default 'legacy',
  add column recipient_name text not null default 'Legacy import',
  add column signature_storage_path text,
  add column reconciliation_id uuid,
  add column reconciled_at timestamptz;

update public.cod_collections c
set store_id=o.store_id
from public.web_orders o
where o.organization_id=c.organization_id and o.id=c.order_id and c.store_id is null;

alter table public.cod_collections
  add constraint cod_collections_store_fk foreign key (organization_id,store_id) references public.stores(organization_id,id),
  add constraint cod_collections_reconciliation_fk foreign key (reconciliation_id) references public.courier_reconciliations(id);

update public.web_orders o
set cod_collected_minor=coalesce((
  select sum(c.amount_minor) from public.cod_collections c
  where c.organization_id=o.organization_id and c.order_id=o.id
),0);

create index cod_collections_pending_courier_idx
  on public.cod_collections(organization_id,store_id,courier_uid,collected_at)
  where reconciliation_id is null;
create index courier_reconciliations_courier_created_idx
  on public.courier_reconciliations(organization_id,store_id,courier_uid,created_at desc);

alter table public.courier_reconciliations enable row level security;
alter table public.courier_reconciliations force row level security;
create policy courier_reconciliations_select_member
  on public.courier_reconciliations for select to authenticated
  using (private.has_org_role(organization_id,null));
revoke all on public.courier_reconciliations from public,anon,authenticated;
grant select on public.courier_reconciliations to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('delivery-proofs','delivery-proofs',false,1048576,array['image/png'])
on conflict (id) do update
set public=false,file_size_limit=1048576,allowed_mime_types=array['image/png'];

drop policy if exists delivery_proofs_select_authorized on storage.objects;
create policy delivery_proofs_select_authorized
on storage.objects for select to authenticated
using (
  bucket_id='delivery-proofs'
  and exists (
    select 1 from public.web_orders o
    where o.organization_id::text=split_part(name,'/',1)
      and o.id::text=split_part(name,'/',2)
      and (o.assigned_courier_uid=auth.uid()::text
        or private.has_org_role(o.organization_id,array['owner','admin','manager']::text[]))
  )
);
drop policy if exists delivery_proofs_insert_authorized on storage.objects;
create policy delivery_proofs_insert_authorized
on storage.objects for insert to authenticated
with check (
  bucket_id='delivery-proofs'
  and exists (
    select 1 from public.web_orders o
    where o.organization_id::text=split_part(name,'/',1)
      and o.id::text=split_part(name,'/',2)
      and (o.assigned_courier_uid=auth.uid()::text
        or private.has_org_role(o.organization_id,array['owner','admin','manager']::text[]))
  )
);
drop policy if exists delivery_proofs_update_authorized on storage.objects;
create policy delivery_proofs_update_authorized
on storage.objects for update to authenticated
using (
  bucket_id='delivery-proofs'
  and exists (
    select 1 from public.web_orders o
    where o.organization_id::text=split_part(name,'/',1)
      and o.id::text=split_part(name,'/',2)
      and (o.assigned_courier_uid=auth.uid()::text
        or private.has_org_role(o.organization_id,array['owner','admin','manager']::text[]))
  )
)
with check (
  bucket_id='delivery-proofs'
  and exists (
    select 1 from public.web_orders o
    where o.organization_id::text=split_part(name,'/',1)
      and o.id::text=split_part(name,'/',2)
      and (o.assigned_courier_uid=auth.uid()::text
        or private.has_org_role(o.organization_id,array['owner','admin','manager']::text[]))
  )
);

revoke all on function public.pos_record_cod_collection(uuid,bigint,text,text,text,text,text) from public,anon;
grant execute on function public.pos_record_cod_collection(uuid,bigint,text,text,text,text,text) to authenticated;
revoke all on function public.pos_reconcile_courier_cod(uuid,uuid,text,bigint,text,text) from public,anon;
grant execute on function public.pos_reconcile_courier_cod(uuid,uuid,text,bigint,text,text) to authenticated;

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

  -- Enforce storefront availability before idempotency replay or any customer write.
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

    -- Demo products may only be ordered through pos_create_demo_web_order,
    -- which sets a transaction-local batch/org context after checking the flag.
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
    v_line_tax := round((v_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;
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
  v_total := v_subtotal + v_delivery_fee;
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
    subtotal_minor, shipping_minor, delivery_fee_minor, discount_minor, tax_minor, total_minor,
    customer_snapshot, shipping_snapshot, idempotency_key, customer_uid,
    fulfillment_mode, delivery_status, payment_status, address_snapshot, tracking_token_hash
  ) values (
    v_order_id, v_org, v_store_id, v_customer.id, v_order_number, 'placed', v_org_row.currency,
    v_subtotal, v_delivery_fee, v_delivery_fee, 0, v_tax, v_total,
    jsonb_build_object('name',v_name,'email',v_email,'phone',v_phone),
    jsonb_build_object('zone_id',v_zone.id,'zone_name',v_zone.name,'fee_minor',v_delivery_fee,'fulfillment_mode','home_delivery'),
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
    v_line_tax := round((v_line_total::numeric * v_product.tax_bps) / (10000 + v_product.tax_bps))::bigint;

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
    jsonb_build_object('order_number',v_order_number,'total_minor',v_total,'currency',v_org_row.currency,'line_count',v_line_count)
  );

  v_result := jsonb_build_object(
    'order_id',v_order_id,'order_number',v_order_number,'status','placed',
    'delivery_status','not_scheduled','payment_status','pending_collection',
    'currency',v_org_row.currency,'subtotal_minor',v_subtotal,
    'shipping_minor',v_delivery_fee,'tax_minor',v_tax,'total_minor',v_total,'delivery_otp',v_delivery_otp,
    'idempotency_key',v_key
  );

  insert into public.mutation_receipts (
    organization_id, idempotency_key, payload_hash, entity_type, entity_id, result
  ) values (v_org, v_key, v_hash, 'web_order', v_order_id, v_result);

  return v_result || jsonb_build_object('tracking_token',v_tracking_token,'replayed',false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pos_record_cod_collection(p_order_id uuid, p_amount_minor bigint, p_recipient_name text, p_otp text, p_signature_path text, p_device_id text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_order public.web_orders%rowtype;
  v_secret private.web_order_delivery_secrets%rowtype;
  v_existing public.cod_collections%rowtype;
  v_collection public.cod_collections%rowtype;
  v_payload_hash text;
  v_attempts integer;
  v_new_collected bigint;
  v_payment_status text;
  v_attempts_remaining integer;
begin
  if v_uid is null then
    raise exception using errcode='28000',message='authentication_required';
  end if;
  if p_order_id is null or p_amount_minor is null or p_amount_minor<=0
     or nullif(btrim(p_recipient_name),'') is null or char_length(p_recipient_name)>160
     or p_otp !~ '^[0-9]{4}$'
     or p_device_id is null or char_length(p_device_id)>80
     or p_idempotency_key !~* '^[0-9a-f-]{36}$' then
    raise exception using errcode='22023',message='cod_collection_payload_invalid';
  end if;

  select * into v_order from public.web_orders
  where id=p_order_id
  for update;
  if not found then raise exception using errcode='P0002',message='web_order_not_found'; end if;

  if not (
    private.is_system_owner()
    or private.has_org_role(v_order.organization_id,array['owner','admin','manager','courier']::text[])
  ) then
    raise exception using errcode='42501',message='cod_collection_forbidden';
  end if;
  if not private.is_system_owner()
     and not private.has_org_role(v_order.organization_id,array['owner','admin','manager']::text[])
     and v_order.assigned_courier_uid is distinct from v_uid then
    raise exception using errcode='42501',message='courier_order_scope_forbidden';
  end if;

  v_payload_hash := encode(extensions.digest(
    p_order_id::text || '|' || p_amount_minor::text || '|' || btrim(p_recipient_name)
      || '|' || p_otp || '|' || coalesce(p_signature_path,'') || '|' || coalesce(p_device_id,''),
    'sha256'
  ),'hex');
  select * into v_existing from public.cod_collections
  where organization_id=v_order.organization_id and idempotency_key=p_idempotency_key
  for update;
  if found then
    if v_existing.payload_hash is distinct from v_payload_hash then
      raise exception using errcode='23505',message='cod_idempotency_key_payload_conflict';
    end if;
    return jsonb_build_object(
      'ok',true,'collection',to_jsonb(v_existing),
      'order',jsonb_build_object('id',v_order.id,'status',v_order.status,'delivery_status',v_order.delivery_status,
        'payment_status',v_order.payment_status,'cod_collected_minor',v_order.cod_collected_minor),
      'replayed',true
    );
  end if;

  if v_order.store_id is null or v_order.delivery_status not in ('out_for_delivery','delivered')
     or v_order.status in ('cancelled','refunded')
     or v_order.payment_status not in ('pending_collection','partially_collected') then
    raise exception using errcode='22023',message='web_order_not_collectible';
  end if;
  if p_amount_minor > greatest(v_order.total_minor-v_order.cod_collected_minor,0) then
    raise exception using errcode='22023',message='cod_amount_exceeds_remaining_balance';
  end if;
  if p_signature_path is null
     or split_part(p_signature_path,'/',1)<>v_order.organization_id::text
     or split_part(p_signature_path,'/',2)<>v_order.id::text
     or split_part(p_signature_path,'/',3)<>p_idempotency_key || '.png'
     or not exists(select 1 from storage.objects so where so.bucket_id='delivery-proofs' and so.name=p_signature_path) then
    raise exception using errcode='22023',message='cod_signature_proof_missing';
  end if;

  select * into v_secret from private.web_order_delivery_secrets
  where organization_id=v_order.organization_id and order_id=v_order.id
  for update;
  if not found then raise exception using errcode='P0002',message='delivery_otp_unavailable'; end if;
  if v_secret.locked_until is not null and v_secret.locked_until>now() then
    return jsonb_build_object('ok',false,'error','delivery_otp_locked','locked_until',v_secret.locked_until);
  end if;
  if encode(extensions.digest(p_otp,'sha256'),'hex') is distinct from v_secret.otp_hash then
    v_attempts := v_secret.otp_attempt_count+1;
    update private.web_order_delivery_secrets
    set otp_attempt_count=v_attempts,
        locked_until=case when v_attempts>=5 then now()+interval '15 minutes' else locked_until end
    where organization_id=v_order.organization_id and order_id=v_order.id;
    v_attempts_remaining := greatest(5-v_attempts,0);
    return jsonb_build_object('ok',false,'error','delivery_otp_invalid','attempts_remaining',v_attempts_remaining);
  end if;

  update private.web_order_delivery_secrets
  set otp_attempt_count=0,locked_until=null
  where organization_id=v_order.organization_id and order_id=v_order.id;

  v_new_collected := v_order.cod_collected_minor+p_amount_minor;
  v_payment_status := case when v_new_collected>=v_order.total_minor then 'collected' else 'partially_collected' end;

  insert into public.cod_collections(
    organization_id,store_id,order_id,courier_uid,amount_minor,idempotency_key,
    device_id,payload_hash,recipient_name,signature_storage_path
  ) values (
    v_order.organization_id,v_order.store_id,v_order.id,v_uid,p_amount_minor,p_idempotency_key,
    p_device_id,v_payload_hash,btrim(p_recipient_name),p_signature_path
  ) returning * into v_collection;

  update public.web_orders
  set status='completed',delivery_status='delivered',payment_status=v_payment_status,
      cod_collected_minor=v_new_collected,updated_at=now()
  where organization_id=v_order.organization_id and id=v_order.id
  returning * into v_order;

  insert into public.web_order_tracking_events(
    organization_id,order_id,event_type,order_status,delivery_status,description,
    location_label,actor_uid,is_customer_visible,is_demo,demo_population_batch_id
  ) values (
    v_order.organization_id,v_order.id,'delivery_status_changed',v_order.status,v_order.delivery_status,
    'Paiement à la livraison encaissé : ' || p_amount_minor::text || ' centimes auprès de ' || btrim(p_recipient_name),
    nullif(concat_ws(', ',v_order.address_snapshot->>'commune',v_order.address_snapshot->>'wilaya'),''),
    v_uid,true,v_order.is_demo,v_order.demo_population_batch_id
  );

  insert into public.audit_logs(
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    v_order.organization_id,v_order.store_id,v_uid,'cod.collection.recorded','cod_collection',v_collection.id,
    jsonb_build_object('order_id',v_order.id,'amount_minor',p_amount_minor,'payment_status',v_payment_status,
      'recipient_name',btrim(p_recipient_name),'signature_storage_path',p_signature_path)
  );

  return jsonb_build_object(
    'ok',true,'collection',to_jsonb(v_collection),
    'order',jsonb_build_object('id',v_order.id,'status',v_order.status,'delivery_status',v_order.delivery_status,
      'payment_status',v_order.payment_status,'cod_collected_minor',v_order.cod_collected_minor),
    'replayed',false
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pos_reconcile_courier_cod(p_organization_id uuid, p_store_id uuid, p_courier_uid text, p_handed_over_minor bigint, p_justification text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_existing public.courier_reconciliations%rowtype;
  v_reconciliation public.courier_reconciliations%rowtype;
  v_expected bigint;
  v_variance bigint;
  v_ids uuid[];
  v_payload_hash text;
begin
  if v_uid is null then raise exception using errcode='28000',message='authentication_required'; end if;
  if not (private.is_system_owner() or private.has_org_role(p_organization_id,array['owner','admin','manager']::text[])) then
    raise exception using errcode='42501',message='cod_reconciliation_forbidden';
  end if;
  if p_store_id is null or nullif(btrim(p_courier_uid),'') is null
     or p_handed_over_minor is null or p_handed_over_minor<0
     or p_idempotency_key !~* '^[0-9a-f-]{36}$'
     or char_length(coalesce(p_justification,''))>1000 then
    raise exception using errcode='22023',message='cod_reconciliation_payload_invalid';
  end if;
  if not exists(select 1 from public.stores s where s.organization_id=p_organization_id and s.id=p_store_id and s.status='active' and s.deleted_at is null) then
    raise exception using errcode='P0002',message='store_not_found_or_inactive';
  end if;

  v_payload_hash := encode(extensions.digest(
    p_organization_id::text || '|' || p_store_id::text || '|' || p_courier_uid || '|'
      || p_handed_over_minor::text || '|' || coalesce(btrim(p_justification),''),
    'sha256'
  ),'hex');
  select * into v_existing from public.courier_reconciliations
  where organization_id=p_organization_id and idempotency_key=p_idempotency_key
  for update;
  if found then
    if v_existing.payload_hash is distinct from v_payload_hash then
      raise exception using errcode='23505',message='cod_reconciliation_idempotency_conflict';
    end if;
    return to_jsonb(v_existing) || jsonb_build_object('replayed',true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||p_store_id::text||':'||p_courier_uid,77));
  perform 1 from public.cod_collections c
  where c.organization_id=p_organization_id and c.store_id=p_store_id
    and c.courier_uid=p_courier_uid and c.reconciliation_id is null
  order by c.collected_at
  for update;
  select coalesce(sum(c.amount_minor),0),coalesce(array_agg(c.id order by c.collected_at),array[]::uuid[])
    into v_expected,v_ids
  from public.cod_collections c
  where c.organization_id=p_organization_id and c.store_id=p_store_id
    and c.courier_uid=p_courier_uid and c.reconciliation_id is null;
  if cardinality(v_ids)=0 then raise exception using errcode='P0002',message='nothing_to_reconcile'; end if;
  v_variance := p_handed_over_minor-v_expected;
  if v_variance<>0 and nullif(btrim(coalesce(p_justification,'')),'') is null then
    raise exception using errcode='22023',message='cod_variance_justification_required';
  end if;

  insert into public.courier_reconciliations(
    organization_id,store_id,courier_uid,expected_minor,handed_over_minor,
    variance_minor,justification,verified_by_uid,collection_ids,idempotency_key,payload_hash
  ) values (
    p_organization_id,p_store_id,p_courier_uid,v_expected,p_handed_over_minor,
    v_variance,nullif(btrim(p_justification),''),v_uid,v_ids,p_idempotency_key,v_payload_hash
  ) returning * into v_reconciliation;

  update public.cod_collections
  set reconciliation_id=v_reconciliation.id,reconciled_at=now()
  where organization_id=p_organization_id and id=any(v_ids);

  insert into public.audit_logs(
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    p_organization_id,p_store_id,v_uid,'cod.courier.reconciled','courier_reconciliation',v_reconciliation.id,
    jsonb_build_object('courier_uid',p_courier_uid,'expected_minor',v_expected,
      'handed_over_minor',p_handed_over_minor,'variance_minor',v_variance,'collection_ids',v_ids)
  );

  return to_jsonb(v_reconciliation) || jsonb_build_object('replayed',false);
end;
$function$
;
