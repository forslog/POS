-- Align customer-account ownership, administrator scope and organization provisioning.
-- Founder provisions the commercial owner; the owner controls account administration.
create or replace function private.has_customer_account_role(
  p_account_id uuid,
  p_roles text[] default null
) returns boolean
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
        and (
          p_roles is null
          or m.role = any(p_roles)
          or (m.role = 'account_owner' and 'account_admin' = any(p_roles))
        )
    ),
    false
  );
$function$;
revoke all on function private.has_customer_account_role(uuid,text[]) from public, anon;
grant execute on function private.has_customer_account_role(uuid,text[]) to authenticated;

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
    raise exception 'confirmed_account_owner_user_not_found' using errcode = '22023';
  end if;

  insert into public.customer_accounts(name, created_by)
  values (btrim(p_name), auth.uid())
  returning id into v_account_id;

  insert into public.customer_account_licenses(account_id, max_organizations)
  values (v_account_id, p_max_organizations);

  insert into public.customer_account_members(account_id,user_id,role,status,created_by)
  values (v_account_id,p_admin_user_id,'account_owner','active',auth.uid());

  return jsonb_build_object(
    'ok',true,'account_id',v_account_id,'account_owner_user_id',p_admin_user_id,
    'max_organizations',p_max_organizations
  );
end;
$function$;
revoke all on function public.pos_create_customer_account(text,uuid,integer) from public, anon;
grant execute on function public.pos_create_customer_account(text,uuid,integer) to authenticated;

create or replace function public.pos_create_customer_account_by_email(
  p_name text,
  p_admin_email text,
  p_max_organizations integer default 1
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_owner_id uuid;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_admin_email,''))) < 5 or position('@' in p_admin_email) < 2 then
    raise exception 'invalid_account_owner_email' using errcode = '22023';
  end if;
  select u.id into v_owner_id
  from auth.users u
  where lower(u.email) = lower(btrim(p_admin_email))
    and u.email_confirmed_at is not null
    and u.deleted_at is null
  limit 1;
  if v_owner_id is null then
    raise exception 'confirmed_account_owner_user_not_found' using errcode = 'P0002';
  end if;
  return public.pos_create_customer_account(p_name,v_owner_id,p_max_organizations);
end;
$function$;
revoke all on function public.pos_create_customer_account_by_email(text,text,integer) from public, anon;
grant execute on function public.pos_create_customer_account_by_email(text,text,integer) to authenticated;

create or replace function public.pos_set_customer_account_admin_mode(
  p_account_id uuid,
  p_admin_mode text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_current_mode text;
  v_admin_count integer;
begin
  if not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode = '42501';
  end if;
  if p_admin_mode not in ('single_admin','per_organization') then
    raise exception 'invalid_admin_mode' using errcode = '22023';
  end if;
  select admin_mode into v_current_mode
  from public.customer_accounts where id=p_account_id and status='active'
  for update;
  if v_current_mode is null then
    raise exception 'customer_account_not_found' using errcode = 'P0002';
  end if;
  if v_current_mode <> p_admin_mode then
    select count(*)::integer into v_admin_count
    from public.customer_account_members
    where account_id=p_account_id and role='account_admin' and status='active';
    if v_admin_count > 0 then
      raise exception 'remove_or_reassign_existing_admins_before_mode_change' using errcode = '23514';
    end if;
    update public.customer_accounts set admin_mode=p_admin_mode,updated_at=now()
    where id=p_account_id;
  end if;
  return jsonb_build_object('ok',true,'account_id',p_account_id,'admin_mode',p_admin_mode);
end;
$function$;
revoke all on function public.pos_set_customer_account_admin_mode(uuid,text) from public, anon;
grant execute on function public.pos_set_customer_account_admin_mode(uuid,text) to authenticated;

create or replace function public.pos_add_customer_account_admin_by_email(
  p_account_id uuid,
  p_admin_email text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
  v_mode text;
  v_org_count integer := 0;
begin
  if not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode = '42501';
  end if;
  select admin_mode into v_mode from public.customer_accounts
  where id=p_account_id and status='active';
  if v_mode is null then raise exception 'customer_account_not_found' using errcode='P0002'; end if;
  if v_mode <> 'single_admin' then
    raise exception 'organization_id_required_for_per_organization_admin_mode' using errcode='22023';
  end if;
  if length(btrim(coalesce(p_admin_email,''))) < 5 or position('@' in p_admin_email) < 2 then
    raise exception 'invalid_account_admin_email' using errcode = '22023';
  end if;
  select u.id into v_admin_id from auth.users u
  where lower(u.email)=lower(btrim(p_admin_email))
    and u.email_confirmed_at is not null and u.deleted_at is null
  limit 1;
  if v_admin_id is null then
    raise exception 'confirmed_account_admin_user_not_found' using errcode = 'P0002';
  end if;

  insert into public.customer_account_members(account_id,user_id,role,status,organization_id,created_by)
  values (p_account_id,v_admin_id,'account_admin','active',null,auth.uid())
  on conflict (account_id,user_id) where role='account_admin' and organization_id is null
  do update set status='active',updated_at=now();

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
  )
  select o.id,u.id::text,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email),
         'admin','active',now(),true
  from public.organizations o
  join auth.users u on u.id=v_admin_id
  where o.customer_account_id=p_account_id and o.deleted_at is null
  on conflict (organization_id,firebase_uid) do update
    set role='admin',status='active',is_active=true,updated_at=now()
    where public.organization_members.role <> 'owner';
  get diagnostics v_org_count = row_count;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  select o.id,auth.uid()::text,'customer_account.admin_added','customer_account_member',v_admin_id,
         jsonb_build_object('account_id',p_account_id,'admin_user_id',v_admin_id,
           'email',lower(btrim(p_admin_email)),'admin_mode',v_mode)
  from public.organizations o where o.customer_account_id=p_account_id and o.deleted_at is null;

  return jsonb_build_object('ok',true,'account_id',p_account_id,'admin_user_id',v_admin_id,
    'organizations_updated',v_org_count,'admin_mode',v_mode);
end;
$function$;
revoke all on function public.pos_add_customer_account_admin_by_email(uuid,text) from public, anon;
grant execute on function public.pos_add_customer_account_admin_by_email(uuid,text) to authenticated;

create or replace function public.pos_assign_customer_account_admin_to_organization(
  p_account_id uuid,
  p_organization_id uuid,
  p_admin_email text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
begin
  if not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.customer_accounts a
    join public.organizations o on o.customer_account_id=a.id
    where a.id=p_account_id and a.admin_mode='per_organization'
      and a.status='active' and o.id=p_organization_id and o.deleted_at is null
  ) then
    raise exception 'organization_admin_scope_invalid' using errcode='22023';
  end if;
  select u.id into v_admin_id from auth.users u
  where lower(u.email)=lower(btrim(coalesce(p_admin_email,'')))
    and u.email_confirmed_at is not null and u.deleted_at is null
  limit 1;
  if v_admin_id is null then
    raise exception 'confirmed_account_admin_user_not_found' using errcode='P0002';
  end if;

  insert into public.customer_account_members(
    account_id,user_id,role,status,organization_id,created_by
  ) values (
    p_account_id,v_admin_id,'account_admin','active',p_organization_id,auth.uid()
  )
  on conflict (account_id,organization_id) where role='account_admin' and organization_id is not null
  do update set user_id=excluded.user_id,status='active',updated_at=now(),created_by=auth.uid();

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
  )
  select p_organization_id,u.id::text,u.email,
    coalesce(u.raw_user_meta_data->>'full_name',u.email),'admin','active',now(),true
  from auth.users u where u.id=v_admin_id
  on conflict (organization_id,firebase_uid) do update
    set role='admin',status='active',is_active=true,updated_at=now()
    where public.organization_members.role <> 'owner';

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(p_organization_id,auth.uid()::text,'customer_account.organization_admin_assigned',
    'customer_account_member',v_admin_id,
    jsonb_build_object('account_id',p_account_id,'admin_user_id',v_admin_id,
      'email',lower(btrim(p_admin_email))));

  return jsonb_build_object('ok',true,'account_id',p_account_id,
    'organization_id',p_organization_id,'admin_user_id',v_admin_id);
end;
$function$;
revoke all on function public.pos_assign_customer_account_admin_to_organization(uuid,uuid,text) from public, anon;
grant execute on function public.pos_assign_customer_account_admin_to_organization(uuid,uuid,text) to authenticated;

create or replace function public.pos_create_account_organization(
  p_account_id uuid,
  p_organization_name text
) returns jsonb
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
  v_mode text;
  v_admin_count integer := 0;
begin
  if v_uid is null or not private.has_customer_account_role(p_account_id,array['account_owner','account_admin']::text[]) then
    raise exception 'customer_account_access_required' using errcode = '42501';
  end if;
  select admin_mode into v_mode from public.customer_accounts
  where id=p_account_id and status='active';
  if v_mode is null then raise exception 'customer_account_not_found' using errcode='P0002'; end if;
  if v_mode='per_organization' and not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required_to_create_organization' using errcode='42501';
  end if;
  if length(btrim(coalesce(p_organization_name,''))) not between 2 and 120 then
    raise exception 'invalid_organization_name' using errcode = '22023';
  end if;

  select l.max_organizations into v_limit
  from public.customer_account_licenses l
  where l.account_id=p_account_id and l.status='active'
    and l.starts_at<=now() and (l.expires_at is null or l.expires_at>now())
  order by l.created_at desc limit 1 for update;
  if v_limit is null then raise exception 'active_account_license_required' using errcode='42501'; end if;

  select count(*)::integer into v_count from public.organizations o
  where o.customer_account_id=p_account_id and o.deleted_at is null;
  if v_count>=v_limit then raise exception 'organization_quota_exceeded' using errcode='23514'; end if;

  v_base:=nullif(trim(both '-' from regexp_replace(lower(trim(p_organization_name)),'[^a-z0-9]+','-','g')),'');
  if v_base is null then v_base:='org'; end if;
  v_slug:=left(v_base,55)||'-'||substr(gen_random_uuid()::text,1,8);

  insert into public.organizations(name,slug,owner_uid,customer_account_id)
  values(btrim(p_organization_name),v_slug,v_uid::text,p_account_id)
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
  from public.roles r join public.permissions p on
    (r.role_key='admin' and p.permission_key not in ('organization.manage','exports.manage'))
    or (r.role_key='manager' and p.permission_key in
      ('products.read','products.create','products.update','products.update_price','stock.read','stock.adjust','stock.transfer','purchases.manage','customers.read','customers.manage','sales.read','sales.create','sales.refund','payments.create','cash.manage','discount.apply','reports.read','orders.manage','media.manage'))
    or (r.role_key='cashier' and p.permission_key in
      ('products.read','stock.read','customers.read','sales.read','sales.create','payments.create','discount.apply'))
    or (r.role_key='courier' and p.permission_key in ('orders.manage'))
  where r.organization_id=v_org_id and r.role_key<>'owner';

  if v_mode='single_admin' then
    insert into public.organization_members(
      organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
    )
    select v_org_id,u.id::text,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email),
      'admin','active',now(),true
    from public.customer_account_members m join auth.users u on u.id=m.user_id
    where m.account_id=p_account_id and m.role='account_admin' and m.status='active'
      and m.organization_id is null
    on conflict (organization_id,firebase_uid) do update
      set role='admin',status='active',is_active=true,updated_at=now()
      where public.organization_members.role <> 'owner';
    get diagnostics v_admin_count = row_count;
  end if;

  insert into public.subscriptions(organization_id,plan_code,status)
  values(v_org_id,'free','active');

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org_id,v_uid::text,'organization.created','organization',v_org_id,
    jsonb_build_object('name',btrim(p_organization_name),'provisioned_by','customer_account_member',
      'customer_account_id',p_account_id,'admin_mode',v_mode,
      'account_admin_memberships_created',v_admin_count));

  return jsonb_build_object('ok',true,'organization_id',v_org_id,
    'customer_account_id',p_account_id,'admin_mode',v_mode,
    'account_admin_memberships_created',v_admin_count);
end;
$function$;
revoke all on function public.pos_create_account_organization(uuid,text) from public, anon;
grant execute on function public.pos_create_account_organization(uuid,text) to authenticated;

comment on function public.pos_create_customer_account(text,uuid,integer) is
  'Founder creates a commercial account and assigns its account_owner; not an organization owner or platform Founder.';
comment on function public.pos_assign_customer_account_admin_to_organization(uuid,uuid,text) is
  'Account owner assigns an account_admin to exactly one organization in per_organization mode.';
