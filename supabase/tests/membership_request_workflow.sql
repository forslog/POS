-- Rollback-only integration test for pending membership onboarding.
-- Uses an existing confirmed user who is already a member of another organization.
begin;
do $$
declare
  v_org uuid;
  v_requester record;
  v_admin record;
  v_request jsonb;
  v_replay jsonb;
  v_request_id uuid;
  v_blocked boolean;
  v_notification_id uuid;
begin
  select o.id into v_org
  from public.organizations o
  where o.status='active' and o.deleted_at is null
    and exists(select 1 from public.organization_members a
      where a.organization_id=o.id and a.role in ('owner','admin')
        and a.status='active' and a.is_active)
    and exists(select 1 from public.organization_members prior
      join auth.users u on u.id::text=prior.firebase_uid and u.email_confirmed_at is not null
      where prior.organization_id<>o.id
        and not exists(select 1 from public.organization_members current_m
          where current_m.organization_id=o.id and current_m.firebase_uid=prior.firebase_uid))
  order by o.created_at limit 1;
  if v_org is null then raise exception 'fixture_missing_cross_org_member_and_admin'; end if;

  select u.id,u.email,prior.display_name into v_requester
  from public.organization_members prior
  join auth.users u on u.id::text=prior.firebase_uid and u.email_confirmed_at is not null
  where prior.organization_id<>v_org
    and not exists(select 1 from public.organization_members m
      where m.organization_id=v_org and m.firebase_uid=u.id::text)
  order by u.created_at limit 1;

  select u.id,u.email into v_admin
  from public.organization_members m
  join auth.users u on u.id::text=m.firebase_uid
  where m.organization_id=v_org and m.role in ('owner','admin')
    and m.status='active' and m.is_active
  order by case when m.role='owner' then 0 else 1 end limit 1;

  perform set_config('request.jwt.claims',
    json_build_object('sub',v_requester.id::text,'email',v_requester.email,'role','authenticated')::text,true);

  if not exists(select 1 from public.pos_list_joinable_organizations() o where o.id=v_org) then
    raise exception 'joinable_organization_not_listed';
  end if;

  v_request := public.pos_request_membership(v_org,'Onboarding integration test');
  v_request_id := (v_request->>'request_id')::uuid;
  if v_request->>'status'<>'pending' then raise exception 'request_not_pending'; end if;

  v_replay := public.pos_request_membership(v_org,'Onboarding integration test');
  if (v_replay->>'request_id')::uuid<>v_request_id then
    raise exception 'duplicate_request_not_idempotent';
  end if;

  if not exists(
    select 1 from jsonb_array_elements(public.pos_list_my_membership_requests()) r
    where r->>'id'=v_request_id::text and r->>'status'='pending'
  ) then raise exception 'requester_request_list_missing'; end if;

  if exists(
    select 1 from jsonb_array_elements(public.pos_list_membership_requests('pending')) r
    where r->>'id'=v_request_id::text
  ) then raise exception 'request_visible_to_non_admin'; end if;

  if not exists(select 1 from public.admin_notifications n
    where n.organization_id=v_org and n.recipient_uid=v_admin.id::text
      and n.notification_type='membership_request' and n.entity_id=v_request_id) then
    raise exception 'admin_notification_missing';
  end if;

  v_blocked := false;
  begin
    perform public.pos_review_membership_request(v_request_id,'approve','manager');
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'requester_reviewed_own_request'; end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub',v_admin.id::text,'email',v_admin.email,'role','authenticated')::text,true);

  if not exists(
    select 1 from jsonb_array_elements(public.pos_list_membership_requests('pending')) r
    where r->>'id'=v_request_id::text
  ) then raise exception 'admin_request_list_missing'; end if;

  if not exists(
    select 1 from jsonb_array_elements(public.pos_list_admin_notifications(50)) n
    where n->>'entity_id'=v_request_id::text and n->>'notification_type'='membership_request'
  ) then raise exception 'admin_notification_list_missing'; end if;

  select id into v_notification_id from public.admin_notifications
  where organization_id=v_org and recipient_uid=v_admin.id::text
    and notification_type='membership_request' and entity_id=v_request_id;
  if not public.pos_mark_notification_read(v_notification_id) then
    raise exception 'admin_notification_mark_read_failed';
  end if;
  if not exists(select 1 from public.admin_notifications where id=v_notification_id and read_at is not null) then
    raise exception 'admin_notification_read_state_missing';
  end if;

  v_blocked := false;
  begin
    perform public.pos_review_membership_request(v_request_id,'approve','owner');
  exception when sqlstate '22023' then v_blocked := true;
  end;
  if not v_blocked then raise exception 'organization_admin_assigned_protected_owner_role'; end if;

  if not exists(select 1 from public.membership_requests r
    where r.id=v_request_id and r.status='pending') then
    raise exception 'invalid_role_attempt_changed_request';
  end if;

  perform public.pos_review_membership_request(v_request_id,'approve','manager');

  if not exists(select 1 from public.organization_members m
    where m.organization_id=v_org and m.firebase_uid=v_requester.id::text
      and m.role='manager' and m.status='active' and m.is_active) then
    raise exception 'approved_membership_missing';
  end if;
  if not exists(select 1 from public.membership_requests r
    where r.id=v_request_id and r.status='approved' and r.assigned_role='manager') then
    raise exception 'request_approval_state_missing';
  end if;
  if not exists(select 1 from public.admin_notifications n
    where n.organization_id=v_org and n.recipient_uid=v_requester.id::text
      and n.notification_type='membership_approved' and n.entity_id=v_request_id) then
    raise exception 'requester_approval_notification_missing';
  end if;
  if (select count(*) from public.organization_members m
      where m.firebase_uid=v_requester.id::text) < 2 then
    raise exception 'cross_org_membership_not_preserved';
  end if;
end
$$;
rollback;
