-- Harden tenant binding and provide a Founder-only path for existing legacy organizations.
create or replace function private.guard_customer_account_assignment()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.customer_account_id is distinct from old.customer_account_id
     and not private.is_system_owner() then
    raise exception 'customer_account_assignment_founder_only' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_customer_account_assignment() from public, anon, authenticated;
drop trigger if exists organizations_guard_customer_account_assignment on public.organizations;
create trigger organizations_guard_customer_account_assignment
before update of customer_account_id on public.organizations
for each row execute function private.guard_customer_account_assignment();

create or replace function private.guard_organization_owner_role()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.role = 'owner' and not private.is_system_owner() then
    raise exception 'organization_owner_assignment_founder_only' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_organization_owner_role() from public, anon, authenticated;
drop trigger if exists organization_members_guard_owner_role on public.organization_members;
create trigger organization_members_guard_owner_role
before insert or update of role on public.organization_members
for each row execute function private.guard_organization_owner_role();

create or replace function public.pos_assign_organization_to_customer_account(
  p_organization_id uuid, p_account_id uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare
  v_limit integer;
  v_count integer;
  v_existing_account uuid;
  v_admin_count integer;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;
  select o.customer_account_id into v_existing_account
  from public.organizations o where o.id = p_organization_id for update;
  if not found then raise exception 'organization_not_found' using errcode = 'P0002'; end if;
  if v_existing_account is not null then
    raise exception 'organization_already_assigned_to_customer_account' using errcode = '23505';
  end if;

  select l.max_organizations into v_limit
  from public.customer_account_licenses l
  join public.customer_accounts a on a.id = l.account_id
  where l.account_id = p_account_id and l.status = 'active' and a.status = 'active'
    and l.starts_at <= now() and (l.expires_at is null or l.expires_at > now())
  order by l.created_at desc limit 1 for update of l;
  if v_limit is null then raise exception 'active_account_license_required' using errcode = '42501'; end if;

  select count(*)::integer into v_count from public.organizations o
  where o.customer_account_id = p_account_id and o.deleted_at is null;
  if v_count >= v_limit then raise exception 'organization_quota_exceeded' using errcode = '23514'; end if;

  select count(*)::integer into v_admin_count from public.customer_account_members m
  where m.account_id = p_account_id and m.role = 'account_admin' and m.status = 'active';
  if v_admin_count = 0 then raise exception 'active_account_admin_required' using errcode = '23514'; end if;

  update public.organizations set customer_account_id = p_account_id, updated_at = now()
  where id = p_organization_id;

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
  )
  select p_organization_id,u.id::text,u.email,
         coalesce(u.raw_user_meta_data->>'full_name',u.email),
         'admin','active',now(),true
  from public.customer_account_members m
  join auth.users u on u.id = m.user_id
  where m.account_id = p_account_id and m.role = 'account_admin' and m.status = 'active'
  on conflict (organization_id,firebase_uid) do nothing;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values (p_organization_id,auth.uid()::text,'organization.assigned_to_customer_account',
    'organization',p_organization_id,
    jsonb_build_object('customer_account_id',p_account_id,'account_admin_memberships_created',v_admin_count));

  return jsonb_build_object('ok',true,'organization_id',p_organization_id,
    'customer_account_id',p_account_id,'account_admin_memberships_created',v_admin_count);
end;
$function$;
revoke all on function public.pos_assign_organization_to_customer_account(uuid,uuid) from public, anon;
grant execute on function public.pos_assign_organization_to_customer_account(uuid,uuid) to authenticated;
