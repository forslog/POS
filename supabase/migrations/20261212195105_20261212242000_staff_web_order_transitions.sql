create or replace function public.pos_transition_web_order(
  p_order_id uuid,
  p_next_status text,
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
  if p_order_id is null or p_next_status not in ('accepted','preparing','ready_for_dispatch') then
    raise exception 'invalid_web_order_transition' using errcode = '22023';
  end if;

  select * into v_order
  from public.web_orders o
  where o.id = p_order_id
  for update;
  if not found then raise exception 'web_order_not_found' using errcode = 'P0002'; end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = v_order.organization_id
    and m.firebase_uid = v_uid and m.is_active = true and m.status = 'active'
  for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'web_order_management_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id = v_order.organization_id
      and s.member_id = v_member.id and s.store_id = v_order.store_id
  ) then
    raise exception 'store_scope_denied' using errcode = '42501';
  end if;

  if v_order.status = p_next_status then
    return jsonb_build_object('order_id',v_order.id,'status',v_order.status,'replayed',true);
  end if;
  if not (
    (v_order.status = 'placed' and p_next_status = 'accepted')
    or (v_order.status = 'accepted' and p_next_status = 'preparing')
    or (v_order.status = 'preparing' and p_next_status = 'ready_for_dispatch')
  ) then
    raise exception 'web_order_transition_not_allowed:%:%',v_order.status,p_next_status using errcode = '42501';
  end if;

  update public.web_orders
  set status = p_next_status
  where organization_id = v_order.organization_id and id = v_order.id;

  insert into public.audit_logs (
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    v_order.organization_id,v_order.store_id,v_uid,'web_order.status_changed',
    'web_order',v_order.id,
    jsonb_build_object('from',v_order.status,'to',p_next_status,'note',left(coalesce(p_note,''),500))
  );

  return jsonb_build_object(
    'order_id',v_order.id,'order_number',v_order.order_number,
    'previous_status',v_order.status,'status',p_next_status,'replayed',false
  );
end;
$$;

revoke all on function public.pos_transition_web_order(uuid,text,text) from public, anon, authenticated;
grant execute on function public.pos_transition_web_order(uuid,text,text) to authenticated;
