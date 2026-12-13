-- Couriers receive order-level access only after explicit assignment.
drop policy if exists web_order_lines_select_member on public.web_order_lines;
create policy web_order_lines_select_scoped
  on public.web_order_lines for select to authenticated
  using (
    private.has_org_role(organization_id, array['owner','admin','manager'])
    or exists (
      select 1 from public.web_orders o
      where o.organization_id = web_order_lines.organization_id
        and o.id = web_order_lines.order_id
        and o.assigned_courier_uid = auth.uid()::text
        and private.has_org_role(o.organization_id, array['courier'])
    )
  );

drop policy if exists web_order_tracking_events_staff_read on public.web_order_tracking_events;
create policy web_order_tracking_events_scoped_read
  on public.web_order_tracking_events for select to authenticated
  using (
    private.has_org_role(organization_id, array['owner','admin','manager'])
    or exists (
      select 1 from public.web_orders o
      where o.organization_id = web_order_tracking_events.organization_id
        and o.id = web_order_tracking_events.order_id
        and o.assigned_courier_uid = auth.uid()::text
        and private.has_org_role(o.organization_id, array['courier'])
    )
  );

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
