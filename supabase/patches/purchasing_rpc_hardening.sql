-- ARCHIVE ONLY — superseded by applied migration:
-- supabase/migrations/20261213213740_purchase_receipt_authorization_and_currency_hardening.sql
-- Do not apply this patch file. Its receipt RPC ordering predates the authorization-before-lock fix.

alter table public.goods_receipt_lines
  add column if not exists variant_id uuid,
  add column if not exists is_demo boolean not null default false,
  add column if not exists demo_population_batch_id uuid;

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.goods_receipt_lines'::regclass and conname='goods_receipt_lines_variant_fk') then
    alter table public.goods_receipt_lines add constraint goods_receipt_lines_variant_fk
      foreign key (organization_id,variant_id) references public.product_variants(organization_id,id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.goods_receipt_lines'::regclass and conname='goods_receipt_lines_demo_batch_fk') then
    alter table public.goods_receipt_lines add constraint goods_receipt_lines_demo_batch_fk
      foreign key (demo_population_batch_id) references public.demo_population_batches(id) on delete restrict;
  end if;
end;
$constraints$;

create unique index if not exists goods_receipt_lines_one_po_line_per_receipt_uq
  on public.goods_receipt_lines(organization_id,goods_receipt_id,purchase_order_line_id);

drop trigger if exists goods_receipt_lines_stamp_populate_demo on public.goods_receipt_lines;
create trigger goods_receipt_lines_stamp_populate_demo
before insert on public.goods_receipt_lines
for each row execute function private.stamp_populate_demo_row();

create or replace function public.pos_create_purchase_order(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_warehouse uuid := nullif(p_request->>'warehouse_id','')::uuid;
  v_supplier uuid := nullif(p_request->>'supplier_id','')::uuid;
  v_product uuid := nullif(p_request->>'product_id','')::uuid;
  v_variant uuid := nullif(p_request->>'variant_id','')::uuid;
  v_qty numeric := (p_request->>'quantity')::numeric;
  v_cost bigint := (p_request->>'unit_cost_minor')::bigint;
  v_note text := nullif(trim(coalesce(p_request->>'note','')),'');
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_hash text;
  v_existing public.mutation_receipts%rowtype;
  v_org_row public.organizations%rowtype;
  v_member public.organization_members%rowtype;
  v_supplier_row public.suppliers%rowtype;
  v_product_row public.products%rowtype;
  v_variant_row public.product_variants%rowtype;
  v_po public.purchase_orders%rowtype;
  v_line public.purchase_order_lines%rowtype;
  v_subtotal bigint;
  v_tax bigint;
  v_number text;
  v_currency text;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_store is null or v_warehouse is null or v_supplier is null or v_product is null
     or v_key is null or length(v_key)<12 or length(v_key)>200
     or v_qty is null or v_qty<=0 or v_qty>1000000
     or v_cost is null or v_cost<0 or v_cost>9000000000000000 then
    raise exception 'invalid_purchase_order_request' using errcode='22023';
  end if;

  select * into v_org_row from public.organizations o
  where o.id=v_org and o.status='active' and o.deleted_at is null for share;
  if not found then raise exception 'organization_not_active' using errcode='42501'; end if;
  v_currency := coalesce(nullif(trim(v_org_row.currency::text),''),nullif(trim(v_org_row.default_currency::text),''),'DZD');

  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active' for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'purchase_order_permission_denied' using errcode='42501';
  end if;
  if not private.has_store_access(v_org,v_store) or not private.has_warehouse_access(v_org,v_warehouse) then
    raise exception 'purchase_order_scope_denied' using errcode='42501';
  end if;
  if not exists(select 1 from public.stores s where s.organization_id=v_org and s.id=v_store and s.status='active' and s.deleted_at is null)
     or not exists(select 1 from public.warehouses w where w.organization_id=v_org and w.id=v_warehouse and w.store_id=v_store and w.status='active') then
    raise exception 'purchase_order_store_warehouse_mismatch' using errcode='22023';
  end if;

  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':purchase-order:'||v_key,19));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash<>v_hash then raise exception 'idempotency_key_payload_conflict' using errcode='23505'; end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;

  select * into v_supplier_row from public.suppliers s
  where s.organization_id=v_org and s.id=v_supplier and s.is_active for share;
  if not found then raise exception 'supplier_not_available' using errcode='P0002'; end if;
  select * into v_product_row from public.products p
  where p.organization_id=v_org and p.id=v_product and p.is_active and p.deleted_at is null for share;
  if not found then raise exception 'purchase_product_unavailable' using errcode='P0002'; end if;

  if v_variant is not null then
    select * into v_variant_row from public.product_variants pv
    where pv.organization_id=v_org and pv.id=v_variant and pv.product_id=v_product and pv.is_active for share;
    if not found then raise exception 'purchase_variant_unavailable' using errcode='P0002'; end if;
  end if;

  v_subtotal := round(v_qty*v_cost)::bigint;
  v_tax := round(v_subtotal*v_product_row.tax_bps/10000.0)::bigint;
  v_number := 'ACH-'||to_char(now() at time zone 'Africa/Algiers','YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));

  insert into public.purchase_orders(
    organization_id,store_id,warehouse_id,supplier_id,order_number,status,currency,
    subtotal_minor,tax_minor,total_minor,ordered_at,created_by,notes
  ) values(v_org,v_store,v_warehouse,v_supplier,v_number,'ordered',v_currency,
    v_subtotal,v_tax,v_subtotal+v_tax,now(),v_uid,v_note)
  returning * into v_po;

  insert into public.purchase_order_lines(
    organization_id,purchase_order_id,product_id,variant_id,description_snapshot,sku_snapshot,
    quantity_ordered,quantity_received,unit_cost_minor,tax_rate
  ) values(v_org,v_po.id,v_product,v_variant,
    case when v_variant is null then v_product_row.name else v_variant_row.name end,
    case when v_variant is null then v_product_row.sku else v_variant_row.sku end,
    v_qty,0,v_cost,v_product_row.tax_bps/10000.0)
  returning * into v_line;

  v_result := jsonb_build_object(
    'purchase_order_id',v_po.id,'order_number',v_po.order_number,'status',v_po.status,
    'supplier_id',v_supplier,'supplier_name',v_supplier_row.name,
    'store_id',v_store,'warehouse_id',v_warehouse,'currency',v_currency,
    'subtotal_minor',v_subtotal,'tax_minor',v_tax,'total_minor',v_subtotal+v_tax,
    'created_at',v_po.created_at,'notes',v_po.notes,'line',jsonb_build_object(
      'id',v_line.id,'product_id',v_product,'variant_id',v_variant,
      'name',v_line.description_snapshot,'sku',v_line.sku_snapshot,
      'quantity_ordered',v_line.quantity_ordered,'quantity_received',v_line.quantity_received,
      'unit_cost_minor',v_line.unit_cost_minor),'replayed',false);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'purchase_order',v_po.id,v_result);
  insert into public.audit_logs(organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_store,v_uid,'purchase_order.created','purchase_order',v_po.id,
    jsonb_build_object('order_number',v_po.order_number,'supplier_id',v_supplier,
      'total_minor',v_po.total_minor,'currency',v_currency,'line_id',v_line.id,'variant_id',v_variant));
  return v_result;
end;
$function$;

create or replace function public.pos_receive_purchase_order(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_po_id uuid := nullif(p_request->>'purchase_order_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_hash text;
  v_existing public.mutation_receipts%rowtype;
  v_org_row public.organizations%rowtype;
  v_member public.organization_members%rowtype;
  v_po public.purchase_orders%rowtype;
  v_line public.purchase_order_lines%rowtype;
  v_receipt public.goods_receipts%rowtype;
  v_balance_id uuid;
  v_outstanding numeric;
  v_receiving numeric;
  v_items jsonb;
  v_has_items boolean := false;
  v_received_count integer := 0;
  v_remaining boolean := false;
  v_item_count integer := 0;
  v_unique_item_count integer := 0;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_po_id is null or v_key is null or length(v_key)<12 or length(v_key)>200 then
    raise exception 'invalid_goods_receipt_request' using errcode='22023';
  end if;
  select * into v_org_row from public.organizations o
  where o.id=v_org and o.status='active' and o.deleted_at is null for share;
  if not found then raise exception 'organization_not_active' using errcode='42501'; end if;

  select * into v_po from public.purchase_orders p
  where p.organization_id=v_org and p.id=v_po_id for update;
  if not found then raise exception 'purchase_order_not_found' using errcode='P0002'; end if;

  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active' for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'goods_receipt_permission_denied' using errcode='42501';
  end if;
  if not private.has_store_access(v_org,v_po.store_id)
     or not private.has_warehouse_access(v_org,v_po.warehouse_id) then
    raise exception 'goods_receipt_scope_denied' using errcode='42501';
  end if;
  if not exists(select 1 from public.stores s where s.organization_id=v_org and s.id=v_po.store_id and s.status='active' and s.deleted_at is null)
     or not exists(select 1 from public.warehouses w where w.organization_id=v_org and w.id=v_po.warehouse_id and w.status='active') then
    raise exception 'goods_receipt_store_warehouse_inactive' using errcode='42501';
  end if;

  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':purchase-receipt:'||v_key,23));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash<>v_hash then raise exception 'idempotency_key_payload_conflict' using errcode='23505'; end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;

  if p_request ? 'items' then
    v_items := p_request->'items';
    v_has_items := true;
    if jsonb_typeof(v_items)<>'array' or jsonb_array_length(v_items)=0 then
      raise exception 'invalid_goods_receipt_items' using errcode='22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_items) as e(value)
      where jsonb_typeof(e.value)<>'object'
         or nullif(e.value->>'purchase_order_line_id','') is null
         or (e.value->>'purchase_order_line_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or jsonb_typeof(e.value->'quantity')<>'number'
         or (e.value->>'quantity')::numeric<=0
    ) then raise exception 'invalid_goods_receipt_item_shape' using errcode='22023'; end if;
    select count(*),count(distinct e.value->>'purchase_order_line_id')
      into v_item_count,v_unique_item_count from jsonb_array_elements(v_items) as e(value);
    if v_item_count<>v_unique_item_count then raise exception 'duplicate_goods_receipt_line' using errcode='22023'; end if;
    if exists (
      select 1 from jsonb_array_elements(v_items) as e(value)
      where not exists(select 1 from public.purchase_order_lines l
        where l.organization_id=v_org and l.purchase_order_id=v_po.id
          and l.id=(e.value->>'purchase_order_line_id')::uuid)
    ) then raise exception 'goods_receipt_line_not_in_purchase_order' using errcode='22023'; end if;
  end if;

  if v_po.status not in ('ordered','partially_received') then
    raise exception 'purchase_order_not_receivable' using errcode='23514';
  end if;

  insert into public.goods_receipts(
    organization_id,purchase_order_id,warehouse_id,receipt_number,status,received_by,received_at
  ) values(v_org,v_po.id,v_po.warehouse_id,
    'REC-'||to_char(now() at time zone 'Africa/Algiers','YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
    'posted',v_uid,now())
  returning * into v_receipt;

  for v_line in
    select * from public.purchase_order_lines l
    where l.organization_id=v_org and l.purchase_order_id=v_po.id order by l.id for update
  loop
    v_outstanding := v_line.quantity_ordered-v_line.quantity_received;
    if v_outstanding<=0 then continue; end if;
    if v_has_items then
      select (e.value->>'quantity')::numeric into v_receiving
      from jsonb_array_elements(v_items) as e(value)
      where e.value->>'purchase_order_line_id'=v_line.id::text limit 1;
      if not found then continue; end if;
    else
      v_receiving := v_outstanding;
    end if;
    if v_receiving is null or v_receiving<=0 or v_receiving>v_outstanding then
      raise exception 'goods_receipt_quantity_invalid:%',v_line.id using errcode='22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(
      v_org::text||':'||v_po.warehouse_id::text||':'||v_line.product_id::text||':'||coalesce(v_line.variant_id::text,''),31));
    select b.id into v_balance_id from public.stock_balances b
    where b.organization_id=v_org and b.warehouse_id=v_po.warehouse_id
      and b.product_id=v_line.product_id and b.variant_id is not distinct from v_line.variant_id for update;
    if v_balance_id is null then
      insert into public.stock_balances(organization_id,warehouse_id,product_id,variant_id,quantity_on_hand,quantity_reserved)
      values(v_org,v_po.warehouse_id,v_line.product_id,v_line.variant_id,0,0) returning id into v_balance_id;
    end if;
    update public.stock_balances set quantity_on_hand=quantity_on_hand+v_receiving,updated_at=now()
    where organization_id=v_org and id=v_balance_id;

    insert into public.stock_movements(
      organization_id,warehouse_id,product_id,variant_id,movement_type,quantity_delta,
      unit_cost_minor,currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
    ) values(v_org,v_po.warehouse_id,v_line.product_id,v_line.variant_id,'purchase_receipt',v_receiving,
      v_line.unit_cost_minor,v_po.currency,'purchase_order',v_po.id,
      v_key||':stock:'||v_line.id::text,v_uid,now());

    insert into public.goods_receipt_lines(
      organization_id,goods_receipt_id,purchase_order_line_id,product_id,variant_id,quantity_received,unit_cost_minor
    ) values(v_org,v_receipt.id,v_line.id,v_line.product_id,v_line.variant_id,v_receiving,v_line.unit_cost_minor);

    update public.purchase_order_lines set quantity_received=quantity_received+v_receiving,updated_at=now()
    where organization_id=v_org and id=v_line.id;
    v_received_count := v_received_count+1;
  end loop;

  if v_received_count=0 then raise exception 'no_outstanding_purchase_quantities' using errcode='23514'; end if;
  select exists(select 1 from public.purchase_order_lines l
    where l.organization_id=v_org and l.purchase_order_id=v_po.id
      and l.quantity_received<l.quantity_ordered) into v_remaining;
  update public.purchase_orders set status=case when v_remaining then 'partially_received' else 'received' end,
    updated_at=now() where organization_id=v_org and id=v_po.id;

  v_result := jsonb_build_object('purchase_order_id',v_po.id,'goods_receipt_id',v_receipt.id,
    'receipt_number',v_receipt.receipt_number,
    'status',case when v_remaining then 'partially_received' else 'received' end,
    'lines_received',v_received_count,'received_at',v_receipt.received_at,'replayed',false);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'goods_receipt',v_receipt.id,v_result);
  insert into public.audit_logs(organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_po.store_id,v_uid,'purchase_order.received','purchase_order',v_po.id,v_result);
  return v_result;
end;
$function$;
