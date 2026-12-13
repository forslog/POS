-- Cancel only empty stock counts exclusively tied to a Populate batch.
-- Manual adjustments remain immutable ledger history and are balanced by a cleanup movement.
CREATE OR REPLACE FUNCTION private.pos_cleanup_demo_population_internal(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_batch uuid := nullif(p_request->>'batch_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_row public.demo_population_batches%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_hash text;
  v_order uuid;
  v_product uuid;
  v_purchase_order uuid;
  v_remaining_suppliers integer := 0;
  v_qty numeric;
  v_deleted_orders integer := 0;
  v_cancelled_stock_counts integer := 0;
  v_archived_products integer := 0;
  v_protected_products integer := 0;
  v_deleted_customers integer := 0;
  v_protected_customers integer := 0;
  v_archived_categories integer := 0;
  v_remaining_products integer := 0;
  v_remaining_customers integer := 0;
  v_remaining_orders integer := 0;
  v_cleanup_movement_id uuid;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_batch is null or v_key is null or length(v_key)<12 or length(v_key)>200 then
    raise exception 'invalid_populate_cleanup_request' using errcode='22023';
  end if;
  if not private.has_org_role(v_org,array['owner','admin']) then
    raise exception 'populate_permission_denied' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':populate-cleanup:'||v_batch::text,19));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  v_hash := md5((p_request-'idempotency_key')::text);
  if found then
    if v_existing.payload_hash<>v_hash then raise exception 'idempotency_key_payload_conflict' using errcode='23505'; end if;
    return v_existing.result||jsonb_build_object('replayed',true);
  end if;
  select * into v_row from public.demo_population_batches
  where organization_id=v_org and id=v_batch for update;
  if not found then raise exception 'populate_batch_not_found' using errcode='P0002'; end if;
  perform set_config('app.populate_batch_id',v_batch::text,true);
  perform set_config('app.populate_org_id',v_org::text,true);
  if v_row.status='cleaned' then
    v_result:=jsonb_build_object('batch_id',v_batch,'status','cleaned','archived_products',0,'protected_products',0);
  else
    -- Cancel only empty stock counts exclusively composed of this batch's demo products.
    -- Preserve their rows as audit history; cancellation releases the product cleanup guard.
    update public.stock_counts sc
    set status='cancelled',
        cancel_reason='Annulé automatiquement lors du nettoyage Populate : inventaire vide lié exclusivement au lot.',
        cancelled_by=v_uid,
        cancelled_at=now(),
        updated_at=now()
    where sc.organization_id=v_org
      and sc.status in ('draft','in_progress')
      and exists (
        select 1 from public.stock_count_lines l
        where l.organization_id=v_org and l.stock_count_id=sc.id
          and l.product_id=any(v_row.product_ids)
      )
      and not exists (
        select 1 from public.stock_count_lines l
        where l.organization_id=v_org and l.stock_count_id=sc.id
          and not (l.product_id=any(v_row.product_ids))
      )
      and not exists (
        select 1 from public.stock_count_lines l
        where l.organization_id=v_org and l.stock_count_id=sc.id
          and (l.counted_quantity is not null or l.counted_at is not null
            or nullif(trim(l.count_note),'') is not null)
      );
    get diagnostics v_cancelled_stock_counts=row_count;

    -- A newly inserted order has one system-generated "order_placed" event.
    -- Any subsequent event, COD collection, return, or status history protects it.
    for v_order in select unnest(v_row.order_ids) loop
      if exists(select 1 from public.cod_collections c where c.organization_id=v_org and c.order_id=v_order)
        or exists(select 1 from public.returns r where r.organization_id=v_org and r.source_type='web_order' and r.source_id=v_order)
        or exists(select 1 from public.web_order_tracking_events e where e.organization_id=v_org and e.order_id=v_order
          and e.event_type<>'order_placed')
        or exists(select 1 from public.order_status_history h where h.organization_id=v_org and h.order_id=v_order) or exists(select 1 from public.web_order_lines l where l.organization_id=v_org and l.order_id=v_order and l.product_id is not null and (exists(select 1 from public.sale_lines x where x.organization_id=v_org and x.product_id=l.product_id) or exists(select 1 from public.purchase_order_lines x where x.organization_id=v_org and x.product_id=l.product_id and not (x.purchase_order_id=any(v_row.purchase_order_ids))) or exists(select 1 from public.stock_count_lines x join public.stock_counts sc on sc.organization_id=x.organization_id and sc.id=x.stock_count_id where x.organization_id=v_org and x.product_id=l.product_id and sc.status <> 'cancelled') or exists(select 1 from public.stock_reservations x where x.organization_id=v_org and x.product_id=l.product_id) or exists(select 1 from public.cart_lines x where x.organization_id=v_org and x.product_id=l.product_id) or exists(select 1 from public.stock_movements m where m.organization_id=v_org and m.product_id=l.product_id and not (m.id=any(v_row.stock_movement_ids)) and coalesce(m.source_type,'') <> 'manual_adjustment') or exists(select 1 from public.stock_balances b where b.organization_id=v_org and b.product_id=l.product_id and not (b.id=any(v_row.stock_balance_ids))))) then
        continue;
      end if;
      delete from public.web_order_tracking_events where organization_id=v_org and order_id=v_order;
      delete from public.web_order_lines where organization_id=v_org and order_id=v_order and is_demo=true and demo_population_batch_id=v_batch;
      delete from public.web_orders where organization_id=v_org and id=v_order and is_demo=true and demo_population_batch_id=v_batch;
      if found then v_deleted_orders:=v_deleted_orders+1; end if;
    end loop;

    -- Preserve received purchase documents and immutable receipt ledger as audit history.
    -- Disable only suppliers that have no purchase order outside this Populate batch.
    update public.suppliers s
    set is_active=false,notes=concat_ws(E'\\n',nullif(s.notes,''),'Désactivé après nettoyage du lot Populate.')
    where s.organization_id=v_org and s.id=any(v_row.supplier_ids) and s.is_demo=true and s.demo_population_batch_id=v_batch
      and not exists(select 1 from public.purchase_orders po
        where po.organization_id=v_org and po.supplier_id=s.id
          and not (po.id=any(v_row.purchase_order_ids)));

    foreach v_product in array v_row.product_ids loop
      if exists(select 1 from public.products p where p.organization_id=v_org and p.id=v_product
        and p.metadata ? 'demo_population_cleaned_at') then
        continue;
      end if;
      if exists(select 1 from public.sale_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.web_order_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.purchase_order_lines x where x.organization_id=v_org and x.product_id=v_product and not (x.purchase_order_id=any(v_row.purchase_order_ids)))
        or exists(select 1 from public.stock_count_lines x join public.stock_counts sc on sc.organization_id=x.organization_id and sc.id=x.stock_count_id where x.organization_id=v_org and x.product_id=v_product and sc.status <> 'cancelled')
        or exists(select 1 from public.stock_reservations x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.cart_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.pos_cart_drafts d where d.organization_id=v_org and exists(
          select 1 from jsonb_array_elements(d.items) it where it->>'product_id'=v_product::text))
        or exists(select 1 from public.stock_movements m where m.organization_id=v_org and m.product_id=v_product and not (m.id=any(v_row.stock_movement_ids)) and coalesce(m.source_type,'') <> 'manual_adjustment')
        or exists(select 1 from public.stock_balances b where b.organization_id=v_org and b.product_id=v_product and not (b.id=any(v_row.stock_balance_ids))) then
        v_protected_products:=v_protected_products+1;
        continue;
      end if;

      -- Ledger rows are append-only and must never be deleted. Compensate the demo
      -- balance, then archive/unpublish the product while preserving its ledger history.
      select coalesce(sum(quantity_on_hand),0) into v_qty
      from public.stock_balances
      where organization_id=v_org and id=any(v_row.stock_balance_ids) and product_id=v_product;
      if v_qty<>0 then
        insert into public.stock_movements(
          organization_id,warehouse_id,product_id,movement_type,quantity_delta,unit_cost_minor,
          currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
        )
        select v_org,b.warehouse_id,v_product,'demo_cleanup',-v_qty,null,'DZD','demo_populate_cleanup',
          v_batch,'populate-cleanup:'||v_batch::text||':'||v_product::text,v_uid,now()
        from public.stock_balances b
        where b.organization_id=v_org and b.id=any(v_row.stock_balance_ids) and b.product_id=v_product
        returning id into v_cleanup_movement_id;
      end if;
      update public.stock_balances
      set quantity_on_hand=0,quantity_reserved=0
      where organization_id=v_org and id=any(v_row.stock_balance_ids) and product_id=v_product;
      update public.products
      set is_active=false,is_public=false,track_stock=false,deleted_at=coalesce(deleted_at,now()),
          metadata=metadata||jsonb_build_object('demo_population_cleaned_at',now())
      where organization_id=v_org and id=v_product and is_demo=true
        and metadata->>'demo_population_batch_id'=v_batch::text;
      if found then v_archived_products:=v_archived_products+1; end if;
    end loop;

    select count(*) into v_archived_products
    from public.products p
    where p.organization_id=v_org and p.id=any(v_row.product_ids)
      and p.metadata ? 'demo_population_cleaned_at';

    foreach v_product in array v_row.customer_ids loop
      if exists(select 1 from public.sales s where s.organization_id=v_org and s.customer_id=v_product)
        or exists(select 1 from public.web_orders o where o.organization_id=v_org and o.customer_id=v_product)
        or exists(select 1 from public.customer_addresses a where a.organization_id=v_org and a.customer_id=v_product)
        or exists(select 1 from public.carts c where c.organization_id=v_org and c.customer_id=v_product) then
        v_protected_customers:=v_protected_customers+1;
      else
        delete from public.customers where organization_id=v_org and id=v_product and is_demo=true and demo_population_batch_id=v_batch;
        if found then v_deleted_customers:=v_deleted_customers+1; end if;
      end if;
    end loop;

    update public.categories c set is_active=false
    where c.organization_id=v_org and c.id=any(v_row.category_ids) and c.is_demo=true and c.demo_population_batch_id=v_batch
      and not exists(select 1 from public.products p where p.organization_id=v_org and p.category_id=c.id and p.is_active=true);
    get diagnostics v_archived_categories=row_count;

    select count(*) into v_remaining_products from public.products p
      where p.organization_id=v_org and p.id=any(v_row.product_ids)
        and not (p.metadata ? 'demo_population_cleaned_at');
    select count(*) into v_remaining_customers from public.customers c
      where c.organization_id=v_org and c.id=any(v_row.customer_ids);
    select count(*) into v_remaining_orders from public.web_orders o
      where o.organization_id=v_org and o.id=any(v_row.order_ids);
    select count(*) into v_remaining_suppliers from public.suppliers s
      where s.organization_id=v_org and s.id=any(v_row.supplier_ids) and s.is_demo=true and s.demo_population_batch_id=v_batch and s.is_active=true;

    update public.demo_population_batches
    set status=case when v_remaining_products=0 and v_remaining_customers=0 and v_remaining_orders=0 and v_remaining_suppliers=0 then 'cleaned' else 'partial' end,
      cleaned_at=case when v_remaining_products=0 and v_remaining_customers=0 and v_remaining_orders=0 and v_remaining_suppliers=0 then now() else null end
    where id=v_batch and organization_id=v_org;

    v_result:=jsonb_build_object('batch_id',v_batch,'deleted_orders',v_deleted_orders,
      'archived_products',v_archived_products,'protected_products',v_protected_products,
      'deleted_customers',v_deleted_customers,'protected_customers',v_protected_customers,
      'archived_categories',v_archived_categories,
      'status',(select status from public.demo_population_batches where id=v_batch),
      'ledger_preserved',true,'deactivated_suppliers',cardinality(v_row.supplier_ids)-v_remaining_suppliers,
      'protected_suppliers',v_remaining_suppliers,
      'cancelled_empty_stock_counts',v_cancelled_stock_counts,
      'preserved_purchase_orders',cardinality(v_row.purchase_order_ids),'preserved_goods_receipts',cardinality(v_row.goods_receipt_ids));
  end if;
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_uid,'demo.populate_cleanup','demo_population_batch',v_batch,v_result);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'demo_population_cleanup',v_batch,v_result);
  perform set_config('app.populate_batch_id','',true);
  perform set_config('app.populate_org_id','',true);
  return v_result||jsonb_build_object('replayed',false);
end;
$function$
;
