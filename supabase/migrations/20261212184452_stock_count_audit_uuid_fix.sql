-- Audit log entity_id is UUID; preserve UUID values in stock-count events.
CREATE OR REPLACE FUNCTION public.pos_cancel_stock_count(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  values(v_org,v_uid,'stock_count.cancelled','stock_count',v_count_id,
    jsonb_build_object('count_number',v_count.count_number,'reason',v_reason));

  return jsonb_build_object('stock_count_id',v_count_id,'count_number',v_count.count_number,'status','cancelled','replayed',false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pos_finalize_stock_count(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  values(v_org,v_uid,'stock_count.completed','stock_count',v_count_id,v_result);

  return v_result || jsonb_build_object('replayed',false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pos_start_stock_count(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  values(v_org,v_uid,'stock_count.started','stock_count',v_count_id,
    jsonb_build_object('count_number',v_count_number,'warehouse_id',v_warehouse,'line_count',v_line_count));

  return jsonb_build_object(
    'stock_count_id',v_count_id,'count_number',v_count_number,
    'warehouse_id',v_warehouse,'status','in_progress','line_count',v_line_count,
    'snapshot_at',now(),'replayed',false
  );
end;
$function$
;
