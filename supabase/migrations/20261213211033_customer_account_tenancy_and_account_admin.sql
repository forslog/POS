-- Account-level customer tenancy. Additive migration: existing organizations remain unassigned
-- until a Founder explicitly provisions/migrates them to a customer account.
create table public.customer_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 160),
  status text not null default 'active' check (status in ('active','suspended','cancelled')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.customer_account_licenses (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.customer_accounts(id) on delete restrict,
  status text not null default 'active' check (status in ('active','suspended','expired')),
  max_organizations integer not null check (max_organizations between 1 and 10000),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_account_licenses_valid_dates check (expires_at is null or expires_at > starts_at)
);
create unique index customer_account_licenses_one_active
  on public.customer_account_licenses(account_id) where status = 'active';

create table public.customer_account_members (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.customer_accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('account_admin')),
  status text not null default 'active' check (status in ('invited','active','suspended')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id,user_id)
);
create index customer_account_members_user_idx on public.customer_account_members(user_id, status);
create index customer_account_licenses_account_idx on public.customer_account_licenses(account_id,status);

alter table public.organizations
  add column customer_account_id uuid references public.customer_accounts(id) on delete restrict;
create index organizations_customer_account_idx
  on public.organizations(customer_account_id) where customer_account_id is not null;

alter table public.customer_accounts enable row level security;
alter table public.customer_account_licenses enable row level security;
alter table public.customer_account_members enable row level security;

create or replace function private.has_customer_account_role(p_account_id uuid, p_roles text[] default null)
returns boolean
language sql stable security definer
set search_path = ''
as $function$
  select coalesce(
    auth.uid() is not null
    and exists (
      select 1
      from public.customer_account_members m
      join public.customer_accounts a on a.id = m.account_id
      where m.account_id = p_account_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and a.status = 'active'
        and (p_roles is null or m.role = any(p_roles))
    ),
    false
  );
$function$;
revoke all on function private.has_customer_account_role(uuid,text[]) from public, anon;
grant execute on function private.has_customer_account_role(uuid,text[]) to authenticated;

create policy customer_accounts_select_member
  on public.customer_accounts for select to authenticated
  using (private.is_system_owner() or private.has_customer_account_role(id, array['account_admin']::text[]));
create policy customer_account_members_select_scope
  on public.customer_account_members for select to authenticated
  using (private.is_system_owner() or private.has_customer_account_role(account_id, array['account_admin']::text[]));
create policy customer_account_licenses_select_scope
  on public.customer_account_licenses for select to authenticated
  using (private.is_system_owner() or private.has_customer_account_role(account_id, array['account_admin']::text[]));

grant select on public.customer_accounts, public.customer_account_members, public.customer_account_licenses to authenticated;
revoke all on public.customer_accounts, public.customer_account_members, public.customer_account_licenses from anon;

create policy organizations_select_account_admin
  on public.organizations for select to authenticated
  using (customer_account_id is not null and private.has_customer_account_role(customer_account_id, array['account_admin']::text[]));
create policy organizations_update_account_admin
  on public.organizations for update to authenticated
  using (customer_account_id is not null and private.has_customer_account_role(customer_account_id, array['account_admin']::text[]))
  with check (customer_account_id is not null and private.has_customer_account_role(customer_account_id, array['account_admin']::text[]));

create policy members_select_account_admin
  on public.organization_members for select to authenticated
  using (exists (
    select 1 from public.organizations o
    where o.id = organization_members.organization_id
      and o.customer_account_id is not null
      and private.has_customer_account_role(o.customer_account_id, array['account_admin']::text[])
  ));
create policy members_insert_account_admin
  on public.organization_members for insert to authenticated
  with check (exists (
    select 1 from public.organizations o
    where o.id = organization_members.organization_id
      and o.customer_account_id is not null
      and private.has_customer_account_role(o.customer_account_id, array['account_admin']::text[])
  ));
create policy members_update_account_admin
  on public.organization_members for update to authenticated
  using (exists (
    select 1 from public.organizations o
    where o.id = organization_members.organization_id
      and o.customer_account_id is not null
      and private.has_customer_account_role(o.customer_account_id, array['account_admin']::text[])
  ))
  with check (exists (
    select 1 from public.organizations o
    where o.id = organization_members.organization_id
      and o.customer_account_id is not null
      and private.has_customer_account_role(o.customer_account_id, array['account_admin']::text[])
  ));
create policy members_delete_account_admin
  on public.organization_members for delete to authenticated
  using (exists (
    select 1 from public.organizations o
    where o.id = organization_members.organization_id
      and o.customer_account_id is not null
      and private.has_customer_account_role(o.customer_account_id, array['account_admin']::text[])
  ));

create or replace function public.pos_create_customer_account(
  p_name text,
  p_admin_user_id uuid,
  p_max_organizations integer default 1
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_account_id uuid;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_name,''))) not between 2 and 160 then
    raise exception 'invalid_account_name' using errcode = '22023';
  end if;
  if p_max_organizations is null or p_max_organizations < 1 or p_max_organizations > 10000 then
    raise exception 'invalid_organization_quota' using errcode = '22023';
  end if;
  if not exists (
    select 1 from auth.users u
    where u.id = p_admin_user_id
      and u.email_confirmed_at is not null
      and u.deleted_at is null
  ) then
    raise exception 'account_admin_auth_user_not_found_or_unconfirmed' using errcode = '22023';
  end if;

  insert into public.customer_accounts(name, created_by)
  values (btrim(p_name), auth.uid())
  returning id into v_account_id;

  insert into public.customer_account_licenses(account_id, max_organizations)
  values (v_account_id, p_max_organizations);

  insert into public.customer_account_members(account_id,user_id,role,status,created_by)
  values (v_account_id,p_admin_user_id,'account_admin','active',auth.uid());

  return jsonb_build_object('ok',true,'account_id',v_account_id,'admin_user_id',p_admin_user_id,'max_organizations',p_max_organizations);
end;
$function$;
revoke all on function public.pos_create_customer_account(text,uuid,integer) from public, anon;
grant execute on function public.pos_create_customer_account(text,uuid,integer) to authenticated;

create or replace function public.pos_create_account_organization(p_account_id uuid, p_organization_name text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_slug text;
  v_base text;
  v_limit integer;
  v_count integer;
begin
  if v_uid is null or not private.has_customer_account_role(p_account_id,array['account_admin']::text[]) then
    raise exception 'account_admin_required' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_organization_name,''))) not between 2 and 120 then
    raise exception 'invalid_organization_name' using errcode = '22023';
  end if;

  select l.max_organizations into v_limit
  from public.customer_account_licenses l
  join public.customer_accounts a on a.id = l.account_id
  where l.account_id = p_account_id
    and l.status = 'active'
    and a.status = 'active'
    and l.starts_at <= now()
    and (l.expires_at is null or l.expires_at > now())
  order by l.created_at desc
  limit 1
  for update of l;
  if v_limit is null then
    raise exception 'active_account_license_required' using errcode = '42501';
  end if;

  select count(*)::integer into v_count
  from public.organizations o
  where o.customer_account_id = p_account_id and o.deleted_at is null;
  if v_count >= v_limit then
    raise exception 'organization_quota_exceeded' using errcode = '23514';
  end if;

  v_base := nullif(trim(both '-' from regexp_replace(lower(trim(p_organization_name)), '[^a-z0-9]+', '-', 'g')), '');
  if v_base is null then v_base := 'org'; end if;
  v_slug := left(v_base,55) || '-' || substr(gen_random_uuid()::text,1,8);

  insert into public.organizations(name,slug,owner_uid,customer_account_id)
  values (btrim(p_organization_name),v_slug,v_uid::text,p_account_id)
  returning id into v_org_id;

  insert into public.roles(organization_id,role_key,name,is_system)
  values
    (v_org_id,'owner','Owner',true),
    (v_org_id,'admin','Admin',true),
    (v_org_id,'manager','Manager',true),
    (v_org_id,'cashier','Cashier',true),
    (v_org_id,'courier','Courier',true);

  insert into public.role_permissions(organization_id,role_id,permission_key,allowed)
  select v_org_id,r.id,p.permission_key,true
  from public.roles r cross join public.permissions p
  where r.organization_id=v_org_id and r.role_key='owner';

  insert into public.role_permissions(organization_id,role_id,permission_key,allowed)
  select v_org_id,r.id,p.permission_key,true
  from public.roles r
  join public.permissions p on
    (r.role_key='admin' and p.permission_key not in ('organization.manage','exports.manage'))
    or (r.role_key='manager' and p.permission_key in
      ('products.read','products.create','products.update','products.update_price','stock.read','stock.adjust','stock.transfer','purchases.manage','customers.read','customers.manage','sales.read','sales.create','sales.refund','payments.create','cash.manage','discount.apply','reports.read','orders.manage','media.manage'))
    or (r.role_key='cashier' and p.permission_key in
      ('products.read','stock.read','customers.read','sales.read','sales.create','payments.create','discount.apply'))
    or (r.role_key='courier' and p.permission_key in ('orders.manage'))
  where r.organization_id=v_org_id and r.role_key<>'owner';

  insert into public.organization_members(organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active)
  select v_org_id,v_uid::text,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email),'admin','active',now(),true
  from auth.users u where u.id=v_uid;

  insert into public.subscriptions(organization_id,plan_code,status)
  values (v_org_id,'free','active');

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values (v_org_id,v_uid::text,'organization.created','organization',v_org_id,
          jsonb_build_object('name',btrim(p_organization_name),'provisioned_by','account_admin','customer_account_id',p_account_id));

  return jsonb_build_object('ok',true,'organization_id',v_org_id,'customer_account_id',p_account_id,'membership_created',true);
end;
$function$;
revoke all on function public.pos_create_account_organization(uuid,text) from public, anon;
grant execute on function public.pos_create_account_organization(uuid,text) to authenticated;

comment on table public.customer_accounts is 'Commercial customer account; distinct from a POS organization and from the global system Founder.';
comment on table public.customer_account_members is 'Account-level membership; account_admin is scoped to all organizations linked to the account.';
comment on table public.customer_account_licenses is 'Account-level organization quota and validity; locked during transactional organization creation.';
comment on column public.organizations.customer_account_id is 'Owning commercial customer account; null for legacy organizations pending explicit Founder assignment.';
