create or replace function public.pos_cancel_my_web_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_order public.web_orders%rowtype;
  v_movement public.stock_movements%rowtype;
  v_cancelled_count integer := 0;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_order_id is null then raise exception 'order_id_required' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid || ':' || p_order_id::text, 29));
  select * into v_order
  from public.web_orders o
  where o.id = p_order_id and o.customer_uid = v_uid
  for update;
  if not found then raise exception 'customer_order_not_found' using errcode = 'P0002'; end if;
  if v_order.status = 'cancelled' then
    return jsonb_build_object('order_id',v_order.id,'status','cancelled','replayed',true);
  end if;
  if v_order.status <> 'placed' or v_order.delivery_status <> 'not_scheduled' then
    raise exception 'order_cancellation_window_closed' using errcode = '42501';
  end if;

  for v_movement in
    select * from public.stock_movements sm
    where sm.organization_id = v_order.organization_id
      and sm.source_type = 'web_order'
      and sm.source_id = v_order.id
    order by sm.warehouse_id, sm.product_id
    for update
  loop
    insert into public.stock_movements (
      organization_id, warehouse_id, product_id, movement_type, quantity_delta,
      unit_cost_minor, currency, source_type, source_id, idempotency_key, actor_uid, occurred_at
    ) values (
      v_movement.organization_id, v_movement.warehouse_id, v_movement.product_id,
      'return', -v_movement.quantity_delta, v_movement.unit_cost_minor, v_movement.currency,
      'web_order_cancel', v_order.id,
      'web-order-cancel:' || v_order.id::text || ':' || v_movement.product_id::text,
      v_uid, now()
    );

    update public.stock_balances
    set quantity_on_hand = quantity_on_hand - v_movement.quantity_delta, updated_at = now()
    where organization_id = v_movement.organization_id
      and warehouse_id = v_movement.warehouse_id
      and product_id = v_movement.product_id
      and variant_id is not distinct from v_movement.variant_id;
    v_cancelled_count := v_cancelled_count + 1;
  end loop;

  update public.web_orders
  set status = 'cancelled', payment_status = 'cancelled'
  where organization_id = v_order.organization_id and id = v_order.id;

  insert into public.audit_logs (
    organization_id, store_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    v_order.organization_id, v_order.store_id, v_uid, 'web_order.cancelled',
    'web_order', v_order.id,
    jsonb_build_object('order_number',v_order.order_number,'restored_stock_lines',v_cancelled_count)
  );

  return jsonb_build_object(
    'order_id',v_order.id,'order_number',v_order.order_number,
    'status','cancelled','restored_stock_lines',v_cancelled_count,'replayed',false
  );
end;
$$;

revoke all on function public.pos_cancel_my_web_order(uuid) from public, anon, authenticated;
grant execute on function public.pos_cancel_my_web_order(uuid) to authenticated;
