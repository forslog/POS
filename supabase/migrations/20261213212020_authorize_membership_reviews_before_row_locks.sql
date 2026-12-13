-- Avoid letting unauthorised callers acquire row locks on membership requests.
-- Resolve the tenant scope without locking, authorize, then lock and revalidate it.
create or replace function public.pos_review_membership_request(
  p_request_id uuid,
  p_decision text,
  p_role text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.membership_requests%rowtype;
  v_organization_id uuid;
  v_actor text := auth.uid()::text;
  v_role text;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode='42501';
  end if;

  select r.organization_id into v_organization_id
  from public.membership_requests r
  where r.id=p_request_id;
  if not found then
    raise exception 'membership_request_not_found' using errcode='P0002';
  end if;
  if not private.has_org_role(v_organization_id,array['owner','admin']) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;

  select * into v_request
  from public.membership_requests r
  where r.id=p_request_id
  for update;
  if not found then
    raise exception 'membership_request_not_found' using errcode='P0002';
  end if;
  if v_request.organization_id is distinct from v_organization_id
     or not private.has_org_role(v_request.organization_id,array['owner','admin']) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'membership_request_already_reviewed' using errcode='55000';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'invalid_membership_decision' using errcode='22023';
  end if;

  if p_decision='approve' then
    v_role := lower(trim(coalesce(p_role,'')));
    if v_role not in ('admin','manager','cashier','courier') then
      raise exception 'invalid_or_protected_membership_role' using errcode='22023';
    end if;
    if exists (
      select 1 from public.organization_members m
      where m.organization_id=v_request.organization_id
        and m.firebase_uid=v_request.requester_uid
    ) then
      raise exception 'membership_already_exists_contact_organization_admin' using errcode='23505';
    end if;
    insert into public.organization_members(
      organization_id,firebase_uid,email,display_name,role,status,invited_by,
      joined_at,is_active,max_discount_bps,max_refund_minor
    ) values (
      v_request.organization_id,v_request.requester_uid,v_request.requester_email,
      v_request.display_name,v_role,'active',v_actor,now(),true,0,0
    );
    update public.membership_requests
    set status='approved',reviewed_at=now(),reviewed_by=v_actor,
        assigned_role=v_role,updated_at=now()
    where id=v_request.id;
    insert into public.audit_logs(
      organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data
    ) values (
      v_request.organization_id,v_actor,'membership_request.approved',
      'membership_request',v_request.id,
      jsonb_build_object('status','pending'),
      jsonb_build_object('status','approved','role',v_role,'requester_uid',v_request.requester_uid)
    );
    insert into public.admin_notifications(
      organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id
    ) values (
      v_request.organization_id,v_request.requester_uid,'membership_approved',
      'Demande acceptée',
      'Votre accès à l’organisation a été approuvé avec le rôle '||v_role||'.',
      'membership_request',v_request.id
    ) on conflict(recipient_uid,notification_type,entity_id) do nothing;
  else
    update public.membership_requests
    set status='rejected',reviewed_at=now(),reviewed_by=v_actor,
        assigned_role=null,updated_at=now()
    where id=v_request.id;
    insert into public.audit_logs(
      organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data
    ) values (
      v_request.organization_id,v_actor,'membership_request.rejected',
      'membership_request',v_request.id,
      jsonb_build_object('status','pending'),
      jsonb_build_object('status','rejected','requester_uid',v_request.requester_uid)
    );
    insert into public.admin_notifications(
      organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id
    ) values (
      v_request.organization_id,v_request.requester_uid,'membership_rejected',
      'Demande refusée',
      'Votre demande d’accès à l’organisation a été refusée.',
      'membership_request',v_request.id
    ) on conflict(recipient_uid,notification_type,entity_id) do nothing;
  end if;

  return jsonb_build_object(
    'request_id',v_request.id,
    'status',case when p_decision='approve' then 'approved' else 'rejected' end,
    'role',case when p_decision='approve' then v_role else null end
  );
end;
$function$;
revoke all on function public.pos_review_membership_request(uuid,text,text) from public, anon;
grant execute on function public.pos_review_membership_request(uuid,text,text) to authenticated;

create or replace function public.pos_review_role_change_request(
  p_request_id uuid,
  p_decision text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.membership_role_change_requests%rowtype;
  v_organization_id uuid;
  v_actor text := auth.uid()::text;
  v_member public.organization_members%rowtype;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode='42501';
  end if;

  select r.organization_id into v_organization_id
  from public.membership_role_change_requests r
  where r.id=p_request_id;
  if not found then
    raise exception 'role_change_request_not_found' using errcode='P0002';
  end if;
  if not private.has_org_role(v_organization_id,array['owner','admin']) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;

  select * into v_request
  from public.membership_role_change_requests r
  where r.id=p_request_id
  for update;
  if not found then
    raise exception 'role_change_request_not_found' using errcode='P0002';
  end if;
  if v_request.organization_id is distinct from v_organization_id
     or not private.has_org_role(v_request.organization_id,array['owner','admin']) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;

  if v_actor=v_request.requester_uid then
    raise exception 'self_approval_forbidden' using errcode='42501';
  end if;
  if v_request.status<>'pending' then
    raise exception 'role_change_request_already_reviewed' using errcode='55000';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'invalid_decision' using errcode='22023';
  end if;

  select * into v_member
  from public.organization_members
  where organization_id=v_request.organization_id
    and firebase_uid=v_request.requester_uid
    and status='active' and is_active=true
  for update;
  if not found or v_member.role<>v_request.previous_role then
    raise exception 'membership_changed_since_request' using errcode='40001';
  end if;

  if p_decision='approve' then
    update public.organization_members
    set role=v_request.requested_role,updated_at=now()
    where id=v_member.id;
  end if;
  update public.membership_role_change_requests
  set status=case when p_decision='approve' then 'approved' else 'rejected' end,
      reviewed_at=now(),reviewed_by=v_actor
  where id=v_request.id;

  insert into public.audit_logs(
    organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_request.organization_id,v_actor,'membership_role_change.'||p_decision,
    'membership_role_change_request',v_request.id,
    jsonb_build_object('role',v_request.previous_role,'status','pending'),
    jsonb_build_object(
      'role',case when p_decision='approve' then v_request.requested_role else v_request.previous_role end,
      'status',p_decision
    )
  );
  insert into public.admin_notifications(
    organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id
  ) values (
    v_request.organization_id,v_request.requester_uid,
    case when p_decision='approve' then 'role_change_approved' else 'role_change_rejected' end,
    case when p_decision='approve' then 'Rôle modifié' else 'Demande de rôle refusée' end,
    case when p_decision='approve'
      then 'Votre rôle est maintenant '||v_request.requested_role||'.'
      else 'Votre demande de changement de rôle a été refusée.' end,
    'role_change_request',v_request.id
  ) on conflict(recipient_uid,notification_type,entity_id) do nothing;

  return jsonb_build_object(
    'request_id',v_request.id,
    'status',case when p_decision='approve' then 'approved' else 'rejected' end
  );
end;
$function$;
revoke all on function public.pos_review_role_change_request(uuid,text) from public, anon;
grant execute on function public.pos_review_role_change_request(uuid,text) to authenticated;
