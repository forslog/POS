-- ARCHIVE ONLY — this local draft does not match the currently deployed
-- pos_request_membership / pos_review_membership_request definitions and has
-- no matching entry in Supabase migration history. Do NOT apply it or rename it
-- to a remote migration version. Reconcile against live definitions first.
-- Follow-up hardening: a user may request membership in several organizations.
-- Existing membership in another organization must not block this request.
-- A decision value of NULL must fail closed.
create or replace function public.pos_request_membership(
  p_organization_id uuid,
  p_display_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_uid text := auth.uid()::text;
  v_email text;
  v_request public.membership_requests%rowtype;
  v_name text;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='42501'; end if;
  select u.email into v_email from auth.users u
  where u.id=auth.uid() and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'confirmed_email_required' using errcode='42501'; end if;
  if private.is_system_owner() then
    raise exception 'system_owner_does_not_need_membership' using errcode='42501';
  end if;
  if exists(select 1 from public.organization_members m
    where m.organization_id=p_organization_id and m.firebase_uid=v_uid) then
    raise exception 'membership_already_exists_contact_organization_admin' using errcode='23505';
  end if;
  if not exists(select 1 from public.organizations o
    where o.id=p_organization_id and o.status='active' and o.deleted_at is null) then
    raise exception 'organization_not_available' using errcode='P0002';
  end if;
  v_name := nullif(left(trim(coalesce(p_display_name,'')),120),'');
  insert into public.membership_requests(organization_id,requester_uid,requester_email,display_name)
  values(p_organization_id,v_uid,v_email,v_name)
  on conflict (organization_id,requester_uid) where status='pending'
  do update set updated_at=now()
  returning * into v_request;
  insert into public.admin_notifications(
    organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id
  )
  select p_organization_id,m.firebase_uid,'membership_request','Nouvelle demande d’accès',
    v_email || ' demande à rejoindre votre organisation.','membership_request',v_request.id
  from public.organization_members m
  where m.organization_id=p_organization_id and m.role in ('owner','admin')
    and m.status='active' and m.is_active=true
  on conflict(recipient_uid,notification_type,entity_id) do nothing;
  return jsonb_build_object('request_id',v_request.id,'status',v_request.status,
    'organization_id',v_request.organization_id);
end;
$function$;

create or replace function public.pos_review_membership_request(
  p_request_id uuid,p_decision text,p_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_request public.membership_requests%rowtype;
  v_actor text := auth.uid()::text;
  v_role text;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode='42501'; end if;
  select * into v_request from public.membership_requests r where r.id=p_request_id for update;
  if not found then raise exception 'membership_request_not_found' using errcode='P0002'; end if;
  if not private.has_org_role(v_request.organization_id,array['owner','admin']) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;
  if v_request.status <> 'pending' then raise exception 'membership_request_already_reviewed' using errcode='55000'; end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'invalid_membership_decision' using errcode='22023';
  end if;
  if p_decision='approve' then
    v_role := lower(trim(coalesce(p_role,'')));
    if v_role not in ('admin','manager','cashier','courier') then
      raise exception 'invalid_or_protected_membership_role' using errcode='22023';
    end if;
    if exists(select 1 from public.organization_members m
      where m.organization_id=v_request.organization_id and m.firebase_uid=v_request.requester_uid) then
      raise exception 'membership_already_exists_contact_organization_admin' using errcode='23505';
    end if;
    insert into public.organization_members(
      organization_id,firebase_uid,email,display_name,role,status,invited_by,
      joined_at,is_active,max_discount_bps,max_refund_minor
    ) values(v_request.organization_id,v_request.requester_uid,v_request.requester_email,
      v_request.display_name,v_role,'active',v_actor,now(),true,0,0);
    update public.membership_requests set status='approved',reviewed_at=now(),
      reviewed_by=v_actor,assigned_role=v_role,updated_at=now() where id=v_request.id;
    insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
    values(v_request.organization_id,v_actor,'membership_request.approved','membership_request',
      v_request.id,jsonb_build_object('status','pending'),
      jsonb_build_object('status','approved','role',v_role,'requester_uid',v_request.requester_uid));
    insert into public.admin_notifications(
      organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id
    ) values(v_request.organization_id,v_request.requester_uid,'membership_approved',
      'Demande acceptée','Votre accès à l’organisation a été approuvé avec le rôle '||v_role||'.',
      'membership_request',v_request.id)
    on conflict(recipient_uid,notification_type,entity_id) do nothing;
  else
    update public.membership_requests set status='rejected',reviewed_at=now(),
      reviewed_by=v_actor,assigned_role=null,updated_at=now() where id=v_request.id;
    insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
    values(v_request.organization_id,v_actor,'membership_request.rejected','membership_request',
      v_request.id,jsonb_build_object('status','pending'),
      jsonb_build_object('status','rejected','requester_uid',v_request.requester_uid));
    insert into public.admin_notifications(
      organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id
    ) values(v_request.organization_id,v_request.requester_uid,'membership_rejected',
      'Demande refusée','Votre demande d’accès à l’organisation a été refusée.',
      'membership_request',v_request.id)
    on conflict(recipient_uid,notification_type,entity_id) do nothing;
  end if;
  return jsonb_build_object('request_id',v_request.id,
    'status',case when p_decision='approve' then 'approved' else 'rejected' end,
    'role',case when p_decision='approve' then v_role else null end);
end;
$function$;
