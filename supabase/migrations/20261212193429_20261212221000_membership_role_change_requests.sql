create table if not exists public.membership_role_change_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  requester_uid text not null,
  previous_role text not null check (previous_role in ('admin','manager','cashier','courier')),
  requested_role text not null check (requested_role in ('admin','manager','cashier','courier')),
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by text,
  constraint membership_role_change_review_state check (
    (status='pending' and reviewed_at is null and reviewed_by is null) or
    (status in ('approved','rejected') and reviewed_at is not null and reviewed_by is not null)
  )
);
create unique index if not exists membership_role_change_one_pending_uidx
  on public.membership_role_change_requests(organization_id,requester_uid)
  where status='pending';
create index if not exists membership_role_change_org_status_idx
  on public.membership_role_change_requests(organization_id,status,requested_at desc);

alter table public.membership_role_change_requests enable row level security;
revoke all on public.membership_role_change_requests from public,anon,authenticated;
grant select on public.membership_role_change_requests to authenticated;
drop policy if exists membership_role_change_select_scoped on public.membership_role_change_requests;
create policy membership_role_change_select_scoped on public.membership_role_change_requests
for select to authenticated using (
  requester_uid=auth.uid()::text or private.has_org_role(organization_id,array['owner','admin'])
);

create or replace function public.pos_request_role_change(
  p_organization_id uuid,p_requested_role text,p_reason text default null
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_uid text:=auth.uid()::text;
  v_current text;
  v_email text;
  v_request public.membership_role_change_requests%rowtype;
  v_role text:=lower(trim(coalesce(p_requested_role,'')));
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='42501'; end if;
  if v_role not in ('admin','manager','cashier','courier') then
    raise exception 'invalid_or_protected_requested_role' using errcode='22023';
  end if;
  select m.role into v_current from public.organization_members m
  where m.organization_id=p_organization_id and m.firebase_uid=v_uid
    and m.status='active' and m.is_active=true for update;
  if v_current is null then raise exception 'active_membership_required' using errcode='42501'; end if;
  if v_current='owner' then raise exception 'owner_role_is_immutable' using errcode='42501'; end if;
  if v_current=v_role then raise exception 'requested_role_is_previous_role' using errcode='22023'; end if;
  select u.email into v_email from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'confirmed_email_required' using errcode='42501'; end if;
  insert into public.membership_role_change_requests(organization_id,requester_uid,previous_role,requested_role,reason)
  values(p_organization_id,v_uid,v_current,v_role,nullif(left(trim(coalesce(p_reason,'')),500),''))
  returning * into v_request;
  insert into public.admin_notifications(organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id)
  select p_organization_id,m.firebase_uid,'role_change_request','Demande de changement de rôle',
    v_email||' demande le rôle '||v_role||' (rôle actuel : '||v_current||').',
    'role_change_request',v_request.id
  from public.organization_members m
  where m.organization_id=p_organization_id and m.role in ('owner','admin')
    and m.status='active' and m.is_active=true and m.firebase_uid<>v_uid
  on conflict(recipient_uid,notification_type,entity_id) do nothing;
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(p_organization_id,v_uid,'membership_role_change.requested','membership_role_change_request',
    v_request.id,jsonb_build_object('previous_role',v_current,'requested_role',v_role));
  return jsonb_build_object('request_id',v_request.id,'status','pending');
end;
$$;

create or replace function public.pos_list_my_role_change_requests()
returns table(id uuid,organization_id uuid,organization_name text,previous_role text,requested_role text,reason text,status text,requested_at timestamptz,reviewed_at timestamptz)
language sql stable security definer set search_path=''
as $$
  select r.id,r.organization_id,o.name,r.previous_role,r.requested_role,r.reason,r.status,r.requested_at,r.reviewed_at
  from public.membership_role_change_requests r
  join public.organizations o on o.id=r.organization_id
  where r.requester_uid=auth.uid()::text
  order by r.requested_at desc limit 50
$$;

create or replace function public.pos_list_org_role_change_requests(p_organization_id uuid,p_status text default 'pending')
returns table(id uuid,organization_id uuid,requester_uid text,requester_email text,display_name text,previous_role text,requested_role text,reason text,status text,requested_at timestamptz)
language plpgsql stable security definer set search_path=''
as $$
begin
  if not private.has_org_role(p_organization_id,array['owner','admin']) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;
  return query
  select r.id,r.organization_id,r.requester_uid,coalesce(u.email,''),m.display_name,
    r.previous_role,r.requested_role,r.reason,r.status,r.requested_at
  from public.membership_role_change_requests r
  left join auth.users u on u.id::text=r.requester_uid
  left join public.organization_members m on m.organization_id=r.organization_id and m.firebase_uid=r.requester_uid
  where r.organization_id=p_organization_id and (p_status is null or r.status=p_status)
  order by r.requested_at desc limit 100;
end;
$$;

create or replace function public.pos_review_role_change_request(
  p_request_id uuid,p_decision text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_request public.membership_role_change_requests%rowtype;
  v_actor text:=auth.uid()::text;
  v_member public.organization_members%rowtype;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode='42501'; end if;
  select * into v_request from public.membership_role_change_requests where id=p_request_id for update;
  if not found then raise exception 'role_change_request_not_found' using errcode='P0002'; end if;
  if not private.has_org_role(v_request.organization_id,array['owner','admin']) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;
  if v_actor=v_request.requester_uid then raise exception 'self_approval_forbidden' using errcode='42501'; end if;
  if v_request.status<>'pending' then raise exception 'role_change_request_already_reviewed' using errcode='55000'; end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'invalid_decision' using errcode='22023';
  end if;
  select * into v_member from public.organization_members
  where organization_id=v_request.organization_id and firebase_uid=v_request.requester_uid
    and status='active' and is_active=true for update;
  if not found or v_member.role<>v_request.previous_role then
    raise exception 'membership_changed_since_request' using errcode='40001';
  end if;
  if p_decision='approve' then
    update public.organization_members set role=v_request.requested_role,updated_at=now()
    where id=v_member.id;
  end if;
  update public.membership_role_change_requests set status=case when p_decision='approve' then 'approved' else 'rejected' end,
    reviewed_at=now(),reviewed_by=v_actor where id=v_request.id;
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
  values(v_request.organization_id,v_actor,'membership_role_change.'||p_decision,
    'membership_role_change_request',v_request.id,
    jsonb_build_object('role',v_request.previous_role,'status','pending'),
    jsonb_build_object('role',case when p_decision='approve' then v_request.requested_role else v_request.previous_role end,'status',p_decision));
  insert into public.admin_notifications(organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id)
  values(v_request.organization_id,v_request.requester_uid,
    case when p_decision='approve' then 'role_change_approved' else 'role_change_rejected' end,
    case when p_decision='approve' then 'Rôle modifié' else 'Demande de rôle refusée' end,
    case when p_decision='approve' then 'Votre rôle est maintenant '||v_request.requested_role||'.' else 'Votre demande de changement de rôle a été refusée.' end,
    'role_change_request',v_request.id)
  on conflict(recipient_uid,notification_type,entity_id) do nothing;
  return jsonb_build_object('request_id',v_request.id,'status',case when p_decision='approve' then 'approved' else 'rejected' end);
end;
$$;

revoke all on function public.pos_request_role_change(uuid,text,text) from public,anon;
revoke all on function public.pos_list_my_role_change_requests() from public,anon;
revoke all on function public.pos_list_org_role_change_requests(uuid,text) from public,anon;
revoke all on function public.pos_review_role_change_request(uuid,text) from public,anon;
grant execute on function public.pos_request_role_change(uuid,text,text) to authenticated;
grant execute on function public.pos_list_my_role_change_requests() to authenticated;
grant execute on function public.pos_list_org_role_change_requests(uuid,text) to authenticated;
grant execute on function public.pos_review_role_change_request(uuid,text) to authenticated;
