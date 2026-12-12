-- System Owner authorization boundary.
-- The system Owner is a platform identity, never an organization membership.
create or replace function private.is_system_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    auth.uid() is not null
    and (select auth.jwt() ->> 'sub') = auth.uid()::text
    and (select auth.jwt() ->> 'email') = 'forslog@gmail.com'
    and exists (
      select 1
      from auth.users u
      where u.id = auth.uid()
        and u.email = 'forslog@gmail.com'
        and u.email_confirmed_at is not null
    ),
    false
  );
$$;

revoke all on function private.is_system_owner() from public, anon;
grant execute on function private.is_system_owner() to authenticated, service_role;

create or replace function public.pos_is_system_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_system_owner();
$$;

revoke all on function public.pos_is_system_owner() from public, anon;
grant execute on function public.pos_is_system_owner() to authenticated;

create or replace function private.has_org_role(
  p_organization_id uuid,
  p_roles text[] default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_system_owner()
    or exists (
      select 1
      from public.organization_members m
      where m.organization_id = p_organization_id
        and m.firebase_uid = (select auth.jwt() ->> 'sub')
        and m.status = 'active'
        and m.is_active = true
        and (p_roles is null or m.role = any(p_roles))
    );
$$;

revoke all on function private.has_org_role(uuid, text[]) from public, anon;
grant execute on function private.has_org_role(uuid, text[]) to authenticated, service_role;

create or replace function private.guard_organization_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.role = 'owner' and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.role = 'owner' and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected'
        using errcode = '42501';
    end if;
    if new.role = 'owner' and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.role = 'owner' and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected'
        using errcode = '42501';
    end if;
    return old;
  end if;

  raise exception 'unsupported_membership_operation';
end;
$$;

drop trigger if exists organization_members_guard_owner on public.organization_members;
create trigger organization_members_guard_owner
before insert or update or delete on public.organization_members
for each row execute function private.guard_organization_owner_membership();

create or replace function private.guard_organization_owner_uid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.owner_uid is distinct from old.owner_uid
     and not private.is_system_owner() then
    raise exception 'organization_owner_uid_protected'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' and not private.is_system_owner() then
    raise exception 'organization_delete_protected'
      using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists organizations_guard_owner_uid on public.organizations;
create trigger organizations_guard_owner_uid
before update of owner_uid or delete on public.organizations
for each row execute function private.guard_organization_owner_uid();

-- The old bootstrap path gave every authenticated user an organization Owner membership.
-- Disable it. Platform provisioning uses pos_create_organization and never creates a membership.
create or replace function public.bootstrap_organization(
  p_auth_user_id text,
  p_organization_name text,
  p_display_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'self_service_owner_bootstrap_disabled'
    using errcode = '42501';
end;
$$;

revoke all on function public.bootstrap_organization(text, text, text) from public, anon, authenticated, service_role;

create or replace function public.pos_create_organization(p_organization_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_org_id uuid;
  v_slug text;
  v_base text;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_organization_name, ''))) not between 2 and 120 then
    raise exception 'invalid_organization_name' using errcode = '22023';
  end if;

  v_base := nullif(trim(both '-' from regexp_replace(lower(trim(p_organization_name)), '[^a-z0-9]+', '-', 'g')), '');
  if v_base is null then v_base := 'org'; end if;
  v_slug := left(v_base, 55) || '-' || substr(gen_random_uuid()::text, 1, 8);

  insert into public.organizations(name, slug, owner_uid)
  values (trim(p_organization_name), v_slug, v_uid)
  returning id into v_org_id;

  insert into public.roles(organization_id, role_key, name, is_system)
  values
    (v_org_id, 'owner', 'Owner', true),
    (v_org_id, 'admin', 'Admin', true),
    (v_org_id, 'manager', 'Manager', true),
    (v_org_id, 'cashier', 'Cashier', true),
    (v_org_id, 'courier', 'Courier', true);

  insert into public.role_permissions(organization_id, role_id, permission_key, allowed)
  select v_org_id, r.id, p.permission_key, true
  from public.roles r cross join public.permissions p
  where r.organization_id = v_org_id and r.role_key = 'owner';

  insert into public.role_permissions(organization_id, role_id, permission_key, allowed)
  select v_org_id, r.id, p.permission_key, true
  from public.roles r
  join public.permissions p on
    (r.role_key = 'admin' and p.permission_key not in ('organization.manage','exports.manage'))
    or (r.role_key = 'manager' and p.permission_key in
      ('products.read','products.create','products.update','products.update_price','stock.read','stock.adjust','stock.transfer','purchases.manage','customers.read','customers.manage','sales.read','sales.create','sales.refund','payments.create','cash.manage','discount.apply','reports.read','orders.manage','media.manage'))
    or (r.role_key = 'cashier' and p.permission_key in
      ('products.read','stock.read','customers.read','sales.read','sales.create','payments.create','discount.apply'))
    or (r.role_key = 'courier' and p.permission_key in ('orders.manage'))
  where r.organization_id = v_org_id and r.role_key <> 'owner';

  insert into public.subscriptions(organization_id, plan_code, status)
  values (v_org_id, 'free', 'active');

  insert into public.audit_logs(organization_id, actor_uid, action, entity_type, entity_id, after_data)
  values (v_org_id, v_uid, 'organization.created', 'organization', v_org_id,
          jsonb_build_object('name', trim(p_organization_name), 'provisioned_by', 'system_owner'));

  return jsonb_build_object('ok', true, 'organization_id', v_org_id, 'membership_created', false);
end;
$$;

revoke all on function public.pos_create_organization(text) from public, anon;
grant execute on function public.pos_create_organization(text) to authenticated;
