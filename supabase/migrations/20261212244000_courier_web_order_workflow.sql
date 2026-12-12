create or replace function public.pos_assign_web_order_courier(
  p_order_id uuid,
  p_courier_uid text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_member public.organization_members%rowtype;
  v_courier public.organization_members%rowtype;
  v_order public.web_orders%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_order_id is null or nullif(trim(p_courier_uid),'') is null then
    raise exception 'invalid_courier_assignment' using errcode = '22023';
  end if;

  select * into v_order from public.web_orders o where o.id=p_order_id for update;
  if not found then raise exception 'web_order_not_found' using errcode = 'P0002'; end if;

  select * into v_member from public.organization_members m
  where m.organization_id=v_order.organization_id and m.firebase_uid=v_uid
    and m.is_active and m.status='active'
  for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'delivery_assignment_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id=v_order.organization_id and s.member_id=v_member.id and s.store_id=v_order.store_id
  ) then raise exception 'store_scope_denied' using errcode = '42501'; end if;

  select * into v_courier from public.organization_members c
  where c.organization_id=v_order.organization_id and c.firebase_uid=p_courier_uid
    and c.role='courier' and c.is_active and c.status='active'
  for share;
  if not found then raise exception 'active_courier_not_found' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id=v_order.organization_id and s.member_id=v_courier.id and s.store_id=v_order.store_id
  ) then raise exception 'courier_store_scope_denied' using errcode = '42501'; end if;
  if v_order.fulfillment_mode <> 'home_delivery' or v_order.status not in ('accepted','preparing','ready_for_dispatch') then
    raise exception 'order_not_ready_for_courier_assignment' using errcode = '42501';
  end if;
  if v_order.assigned_courier_uid is not null then
    if v_order.assigned_courier_uid = p_courier_uid then
      return jsonb_build_object('order_id',v_order.id,'courier_uid',p_courier_uid,'replayed',true);
    end if;
    raise exception 'order_already_assigned' using errcode = '23505';
  end if;

  update public.web_orders
  set assigned_courier_uid=p_courier_uid, delivery_status='assigned'
  where organization_id=v_order.organization_id and id=v_order.id;

  insert into public.audit_logs (
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    v_order.organization_id,v_order.store_id,v_uid,'web_order.courier_assigned',
    'web_order',v_order.id,jsonb_build_object('courier_uid',p_courier_uid)
  );

  return jsonb_build_object('order_id',v_order.id,'courier_uid',p_courier_uid,'delivery_status','assigned','replayed',false);
end;
$$;

create or replace function public.pos_transition_web_delivery(
  p_order_id uuid,
  p_next_delivery_status text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_member public.organization_members%rowtype;
  v_order public.web_orders%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_order_id is null or p_next_delivery_status not in (
    'picked_up','in_transit','out_for_delivery','delivered','delivery_failed','returned_to_store'
  ) then raise exception 'invalid_delivery_transition' using errcode = '22023'; end if;

  select * into v_order from public.web_orders o where o.id=p_order_id for update;
  if not found then raise exception 'web_order_not_found' using errcode = 'P0002'; end if;

  select * into v_member from public.organization_members m
  where m.organization_id=v_order.organization_id and m.firebase_uid=v_uid
    and m.is_active and m.status='active'
  for share;
  if not found then raise exception 'delivery_transition_permission_denied' using errcode = '42501'; end if;

  if v_member.role='courier' then
    if v_order.assigned_courier_uid is distinct from v_uid then
      raise exception 'courier_not_assigned_to_order' using errcode = '42501';
    end if;
  elsif v_member.role in ('owner','admin','manager') then
    if v_member.role not in ('owner','admin') and not exists (
      select 1 from public.member_store_scopes s
      where s.organization_id=v_order.organization_id and s.member_id=v_member.id and s.store_id=v_order.store_id
    ) then raise exception 'store_scope_denied' using errcode = '42501'; end if;
  else
    raise exception 'delivery_transition_permission_denied' using errcode = '42501';
  end if;

  if v_order.delivery_status = p_next_delivery_status then
    return jsonb_build_object('order_id',v_order.id,'delivery_status',v_order.delivery_status,'replayed',true);
  end if;
  if not (
    (v_order.delivery_status='assigned' and p_next_delivery_status in ('picked_up','delivery_failed'))
    or (v_order.delivery_status='picked_up' and p_next_delivery_status in ('in_transit','delivery_failed'))
    or (v_order.delivery_status='in_transit' and p_next_delivery_status in ('out_for_delivery','delivery_failed'))
    or (v_order.delivery_status='out_for_delivery' and p_next_delivery_status in ('delivered','delivery_failed'))
    or (v_order.delivery_status='delivery_failed' and p_next_delivery_status in ('out_for_delivery','returned_to_store'))
  ) then
    raise exception 'delivery_transition_not_allowed:%:%',v_order.delivery_status,p_next_delivery_status using errcode = '42501';
  end if;

  update public.web_orders
  set delivery_status=p_next_delivery_status,
      status=case when p_next_delivery_status='delivered' then 'completed' else status end
  where organization_id=v_order.organization_id and id=v_order.id;

  insert into public.audit_logs (
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    v_order.organization_id,v_order.store_id,v_uid,'web_order.delivery_status_changed',
    'web_order',v_order.id,
    jsonb_build_object('from',v_order.delivery_status,'to',p_next_delivery_status,'note',left(coalesce(p_note,''),500))
  );

  return jsonb_build_object(
    'order_id',v_order.id,'previous_delivery_status',v_order.delivery_status,
    'delivery_status',p_next_delivery_status,
    'order_status',case when p_next_delivery_status='delivered' then 'completed' else v_order.status end,
    'replayed',false
  );
end;
$$;

revoke all on function public.pos_assign_web_order_courier(uuid,text) from public, anon, authenticated;
revoke all on function public.pos_transition_web_delivery(uuid,text,text) from public, anon, authenticated;
grant execute on function public.pos_assign_web_order_courier(uuid,text) to authenticated;
grant execute on function public.pos_transition_web_delivery(uuid,text,text) to authenticated;
