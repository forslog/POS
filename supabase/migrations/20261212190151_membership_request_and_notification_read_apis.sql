create or replace function public.pos_list_my_membership_requests()
returns jsonb language sql stable security definer set search_path=''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'organization_id',r.organization_id,'organization_name',o.name,
    'status',r.status,'requested_at',r.requested_at,'reviewed_at',r.reviewed_at,
    'assigned_role',r.assigned_role
  ) order by r.requested_at desc),'[]'::jsonb)
  from public.membership_requests r join public.organizations o on o.id=r.organization_id
  where r.requester_uid=auth.uid()::text;
$function$;

create or replace function public.pos_list_membership_requests(p_status text default 'pending')
returns jsonb language plpgsql stable security definer set search_path=''
as $function$
declare v_result jsonb;
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode='42501'; end if;
  if p_status is not null and p_status not in ('pending','approved','rejected') then
    raise exception 'invalid_membership_request_status' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'organization_id',r.organization_id,'organization_name',o.name,
    'requester_uid',r.requester_uid,'requester_email',r.requester_email,
    'display_name',r.display_name,'status',r.status,'requested_at',r.requested_at,
    'reviewed_at',r.reviewed_at,'assigned_role',r.assigned_role
  ) order by r.requested_at desc),'[]'::jsonb)
  into v_result
  from public.membership_requests r join public.organizations o on o.id=r.organization_id
  where (p_status is null or r.status=p_status)
    and private.has_org_role(r.organization_id,array['owner','admin']);
  return v_result;
end;
$function$;

create or replace function public.pos_list_admin_notifications(p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path=''
as $function$
declare v_result jsonb; v_limit integer := greatest(1,least(coalesce(p_limit,50),100));
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode='42501'; end if;
  select coalesce(jsonb_agg(item order by created_at desc),'[]'::jsonb)
  into v_result
  from (
    select jsonb_build_object(
      'id',n.id,'organization_id',n.organization_id,'notification_type',n.notification_type,
      'title',n.title,'message',n.message,'entity_type',n.entity_type,
      'entity_id',n.entity_id,'created_at',n.created_at,'read_at',n.read_at
    ) item,n.created_at
    from public.admin_notifications n
    where n.recipient_uid=auth.uid()::text
       or private.has_org_role(n.organization_id,array['owner','admin'])
    order by n.created_at desc limit v_limit
  ) q;
  return v_result;
end;
$function$;

revoke all on function public.pos_list_my_membership_requests() from public,anon;
revoke all on function public.pos_list_membership_requests(text) from public,anon;
revoke all on function public.pos_list_admin_notifications(integer) from public,anon;
grant execute on function public.pos_list_my_membership_requests() to authenticated;
grant execute on function public.pos_list_membership_requests(text) to authenticated;
grant execute on function public.pos_list_admin_notifications(integer) to authenticated;
