-- Add auditable purchase-order editing and cancellation without mutating stock.
alter table public.purchase_orders
  add column if not exists cancellation_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by text;

CREATE OR REPLACE FUNCTION public.pos_update_purchase_order(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_po_id uuid := nullif(p_request->>'purchase_order_id','')::uuid;
  v_supplier_id uuid := nullif(p_request->>'supplier_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_expected_updated_at timestamptz;
  v_notes text := nullif(trim(coalesce(p_request->>'notes','')),'');
  v_lines jsonb := p_request->'lines';
  v_hash text;
  v_existing public.mutation_receipts%rowtype;
  v_org_row public.organizations%rowtype;
  v_member public.organization_members%rowtype;
  v_po public.purchase_orders%rowtype;
  v_supplier public.suppliers%rowtype;
  v_line public.purchase_order_lines%rowtype;
  v_item jsonb;
  v_item_count integer;
  v_unique_item_count integer;
  v_line_count integer;
  v_subtotal bigint;
  v_tax bigint;
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_po_id is null or v_supplier_id is null
     or v_key is null or v_key !~* '^[0-9a-f-]{36}$'
     or jsonb_typeof(v_lines) is distinct from 'array'
     or jsonb_array_length(v_lines)=0 or jsonb_array_length(v_lines)>100
     or length(coalesce(v_notes,''))>1000 then
    raise exception 'invalid_purchase_order_update_request' using errcode='22023';
  end if;
  if nullif(trim(p_request->>'expected_updated_at'),'') is not null then
    begin
      v_expected_updated_at := (p_request->>'expected_updated_at')::timestamptz;
    exception when others then
      raise exception 'invalid_purchase_order_version' using errcode='22023';
    end;
  end if;
  if exists(
    select 1 from jsonb_array_elements(v_lines) as e(value)
    where jsonb_typeof(e.value) is distinct from 'object'
       or nullif(e.value->>'purchase_order_line_id','') is null
       or (e.value->>'purchase_order_line_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(e.value->'quantity') is distinct from 'number'
       or (e.value->>'quantity')::numeric<=0
       or (e.value->>'quantity')::numeric>1000000
       or jsonb_typeof(e.value->'unit_cost_minor') is distinct from 'number'
       or (e.value->>'unit_cost_minor')::numeric<0
       or (e.value->>'unit_cost_minor')::numeric>9000000000000000
       or trunc((e.value->>'unit_cost_minor')::numeric)<>(e.value->>'unit_cost_minor')::numeric
  ) then
    raise exception 'invalid_purchase_order_line_update' using errcode='22023';
  end if;
  select count(*),count(distinct e.value->>'purchase_order_line_id')
  into v_item_count,v_unique_item_count
  from jsonb_array_elements(v_lines) as e(value);
  if v_item_count<>v_unique_item_count then
    raise exception 'duplicate_purchase_order_line_update' using errcode='22023';
  end if;

  select * into v_org_row from public.organizations o
  where o.id=v_org and o.status='active' and o.deleted_at is null for share;
  if not found then raise exception 'organization_not_active' using errcode='42501'; end if;
  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active' for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'purchase_order_permission_denied' using errcode='42501';
  end if;

  select * into v_po from public.purchase_orders p
  where p.organization_id=v_org and p.id=v_po_id for update;
  if not found then raise exception 'purchase_order_not_found' using errcode='P0002'; end if;
  if not private.has_store_access(v_org,v_po.store_id)
     or not private.has_warehouse_access(v_org,v_po.warehouse_id) then
    raise exception 'purchase_order_scope_denied' using errcode='42501';
  end if;
  if not exists(select 1 from public.stores s where s.organization_id=v_org and s.id=v_po.store_id and s.status='active' and s.deleted_at is null)
     or not exists(select 1 from public.warehouses w where w.organization_id=v_org and w.id=v_po.warehouse_id and w.status='active') then
    raise exception 'purchase_order_store_warehouse_inactive' using errcode='42501';
  end if;

  v_hash := md5((p_request-'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':purchase-order-update:'||v_key,29));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash<>v_hash then
      raise exception 'purchase_order_update_idempotency_conflict' using errcode='23505';
    end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;

  if v_expected_updated_at is not null and v_po.updated_at is distinct from v_expected_updated_at then
    raise exception 'purchase_order_version_conflict' using errcode='40001';
  end if;
  if v_po.status not in ('draft','ordered')
     or exists(select 1 from public.goods_receipts r where r.organization_id=v_org and r.purchase_order_id=v_po.id)
     or exists(select 1 from public.purchase_order_lines l where l.organization_id=v_org and l.purchase_order_id=v_po.id and l.quantity_received>0) then
    raise exception 'purchase_order_locked_after_receipt' using errcode='23514';
  end if;

  select * into v_supplier from public.suppliers s
  where s.organization_id=v_org and s.id=v_supplier_id and s.is_active for share;
  if not found then raise exception 'supplier_not_available' using errcode='P0002'; end if;

  select count(*) into v_line_count from public.purchase_order_lines l
  where l.organization_id=v_org and l.purchase_order_id=v_po.id;
  if v_line_count<>v_item_count or exists(
    select 1 from jsonb_array_elements(v_lines) as e(value)
    where not exists(
      select 1 from public.purchase_order_lines l
      where l.organization_id=v_org and l.purchase_order_id=v_po.id
        and l.id=(e.value->>'purchase_order_line_id')::uuid
    )
  ) then
    raise exception 'purchase_order_line_set_mismatch' using errcode='22023';
  end if;

  v_before := jsonb_build_object(
    'supplier_id',v_po.supplier_id,'notes',v_po.notes,
    'subtotal_minor',v_po.subtotal_minor,'tax_minor',v_po.tax_minor,'total_minor',v_po.total_minor,
    'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'quantity',l.quantity_ordered,'unit_cost_minor',l.unit_cost_minor) order by l.id),'[]'::jsonb)
      from public.purchase_order_lines l where l.organization_id=v_org and l.purchase_order_id=v_po.id)
  );

  for v_item in select value from jsonb_array_elements(v_lines)
  loop
    update public.purchase_order_lines
    set quantity_ordered=(v_item->>'quantity')::numeric,
        unit_cost_minor=(v_item->>'unit_cost_minor')::bigint,
        updated_at=now()
    where organization_id=v_org and purchase_order_id=v_po.id
      and id=(v_item->>'purchase_order_line_id')::uuid;
  end loop;

  select coalesce(sum(round(l.quantity_ordered*l.unit_cost_minor)::bigint),0),
         coalesce(sum(round(round(l.quantity_ordered*l.unit_cost_minor)*l.tax_rate)::bigint),0)
  into v_subtotal,v_tax
  from public.purchase_order_lines l
  where l.organization_id=v_org and l.purchase_order_id=v_po.id;

  update public.purchase_orders
  set supplier_id=v_supplier_id,notes=v_notes,
      subtotal_minor=v_subtotal,tax_minor=v_tax,total_minor=v_subtotal+v_tax,updated_at=now()
  where organization_id=v_org and id=v_po.id
  returning * into v_po;

  v_after := jsonb_build_object(
    'supplier_id',v_po.supplier_id,'supplier_name',v_supplier.name,'notes',v_po.notes,
    'subtotal_minor',v_po.subtotal_minor,'tax_minor',v_po.tax_minor,'total_minor',v_po.total_minor,
    'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'quantity',l.quantity_ordered,'unit_cost_minor',l.unit_cost_minor) order by l.id),'[]'::jsonb)
      from public.purchase_order_lines l where l.organization_id=v_org and l.purchase_order_id=v_po.id)
  );
  v_result := jsonb_build_object(
    'purchase_order_id',v_po.id,'supplier_id',v_po.supplier_id,'supplier_name',v_supplier.name,
    'status',v_po.status,'subtotal_minor',v_po.subtotal_minor,'tax_minor',v_po.tax_minor,
    'total_minor',v_po.total_minor,'notes',v_po.notes,'updated_at',v_po.updated_at,'replayed',false
  );
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'purchase_order',v_po.id,v_result);
  insert into public.audit_logs(organization_id,store_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_po.store_id,v_uid,'purchase_order.updated','purchase_order',v_po.id,v_before,v_after);
  return v_result;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.pos_cancel_purchase_order(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_po_id uuid := nullif(p_request->>'purchase_order_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_reason text := trim(coalesce(p_request->>'reason',''));
  v_expected_updated_at timestamptz;
  v_hash text;
  v_existing public.mutation_receipts%rowtype;
  v_org_row public.organizations%rowtype;
  v_member public.organization_members%rowtype;
  v_po public.purchase_orders%rowtype;
  v_before jsonb;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_po_id is null or v_key is null or v_key !~* '^[0-9a-f-]{36}$'
     or length(v_reason)<3 or length(v_reason)>500 then
    raise exception 'invalid_purchase_order_cancellation_request' using errcode='22023';
  end if;
  if nullif(trim(p_request->>'expected_updated_at'),'') is not null then
    begin
      v_expected_updated_at := (p_request->>'expected_updated_at')::timestamptz;
    exception when others then
      raise exception 'invalid_purchase_order_version' using errcode='22023';
    end;
  end if;
  select * into v_org_row from public.organizations o
  where o.id=v_org and o.status='active' and o.deleted_at is null for share;
  if not found then raise exception 'organization_not_active' using errcode='42501'; end if;
  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active' for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'purchase_order_permission_denied' using errcode='42501';
  end if;
  select * into v_po from public.purchase_orders p
  where p.organization_id=v_org and p.id=v_po_id for update;
  if not found then raise exception 'purchase_order_not_found' using errcode='P0002'; end if;
  if not private.has_store_access(v_org,v_po.store_id)
     or not private.has_warehouse_access(v_org,v_po.warehouse_id) then
    raise exception 'purchase_order_scope_denied' using errcode='42501';
  end if;

  v_hash := md5((p_request-'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':purchase-order-cancel:'||v_key,30));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash<>v_hash then
      raise exception 'purchase_order_cancel_idempotency_conflict' using errcode='23505';
    end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;

  if v_expected_updated_at is not null and v_po.updated_at is distinct from v_expected_updated_at then
    raise exception 'purchase_order_version_conflict' using errcode='40001';
  end if;
  if v_po.status not in ('draft','ordered','partially_received') then
    raise exception 'purchase_order_not_cancellable' using errcode='23514';
  end if;
  v_before := jsonb_build_object(
    'status',v_po.status,'supplier_id',v_po.supplier_id,
    'total_minor',v_po.total_minor,
    'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'quantity_ordered',l.quantity_ordered,'quantity_received',l.quantity_received) order by l.id),'[]'::jsonb)
      from public.purchase_order_lines l where l.organization_id=v_org and l.purchase_order_id=v_po.id)
  );
  update public.purchase_orders
  set status='cancelled',cancellation_reason=v_reason,cancelled_at=now(),cancelled_by=v_uid,updated_at=now()
  where organization_id=v_org and id=v_po.id
  returning * into v_po;
  v_result := jsonb_build_object(
    'purchase_order_id',v_po.id,'status',v_po.status,
    'cancellation_reason',v_po.cancellation_reason,'cancelled_at',v_po.cancelled_at,
    'cancelled_by',v_po.cancelled_by,'updated_at',v_po.updated_at,'replayed',false
  );
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'purchase_order',v_po.id,v_result);
  insert into public.audit_logs(organization_id,store_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_po.store_id,v_uid,'purchase_order.cancelled','purchase_order',v_po.id,v_before,v_result);
  return v_result;
end;
$function$
;
revoke all on function public.pos_update_purchase_order(jsonb) from public,anon;
grant execute on function public.pos_update_purchase_order(jsonb) to authenticated;
revoke all on function public.pos_cancel_purchase_order(jsonb) from public,anon;
grant execute on function public.pos_cancel_purchase_order(jsonb) to authenticated;
