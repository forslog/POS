-- One customer account owns exactly one organization; commercial capacity is measured
-- in stores, servers and registers rather than organizations.
do $$
begin
  if exists (
    select 1
    from public.organizations
    where customer_account_id is not null
    group by customer_account_id
    having count(*) > 1
  ) then
    raise exception 'customer_account_has_multiple_organizations: reconcile existing accounts before applying the one-organization model';
  end if;
end;
$$;

alter table public.customer_account_licenses
  add column if not exists max_stores integer not null default 1,
  add column if not exists max_servers integer not null default 1,
  add column if not exists max_registers integer not null default 1,
  add column if not exists max_terminals integer not null default 1;

alter table public.customer_account_licenses
  drop constraint if exists customer_account_licenses_max_stores_check,
  drop constraint if exists customer_account_licenses_max_servers_check,
  drop constraint if exists customer_account_licenses_max_registers_check,
  drop constraint if exists customer_account_licenses_max_terminals_check,
  drop constraint if exists customer_account_licenses_max_organizations_check;

alter table public.customer_account_licenses
  add constraint customer_account_licenses_max_stores_check check (max_stores between 1 and 10000),
  add constraint customer_account_licenses_max_servers_check check (max_servers between 1 and 10000),
  add constraint customer_account_licenses_max_registers_check check (max_registers between 1 and 100000),
  add constraint customer_account_licenses_max_terminals_check check (max_terminals between 1 and 100000),
  add constraint customer_account_licenses_single_organization_check check (max_organizations = 1);

update public.customer_account_licenses
set max_organizations = 1,
    max_stores = greatest(max_stores, 1),
    max_servers = greatest(max_servers, 1),
    max_registers = greatest(max_registers, 1),
    max_terminals = greatest(max_terminals, 1);

create unique index if not exists organizations_one_per_customer_account
  on public.organizations(customer_account_id)
  where customer_account_id is not null;

comment on column public.customer_account_licenses.max_organizations is
  'Deprecated compatibility field. Every customer account owns exactly one organization; value is constrained to 1.';
comment on column public.customer_account_licenses.max_stores is
  'Maximum active stores allowed for the single organization owned by this customer account.';
comment on column public.customer_account_licenses.max_servers is
  'Maximum paired local store-server installations allowed by this customer account license.';
comment on column public.customer_account_licenses.max_registers is
  'Maximum POS registers allowed across all stores in this customer account.';
comment on column public.customer_account_licenses.max_terminals is
  'Maximum enrolled POS terminals allowed by this customer account license.';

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
  v_store_quota integer := coalesce(p_max_organizations, 1);
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_name,''))) not between 2 and 160 then
    raise exception 'invalid_account_name' using errcode = '22023';
  end if;
  if v_store_quota < 1 or v_store_quota > 10000 then
    raise exception 'invalid_store_quota' using errcode = '22023';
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

  insert into public.customer_account_licenses(
    account_id, max_organizations, max_stores, max_servers, max_registers, max_terminals
  )
  values (v_account_id, 1, v_store_quota, 1, 1, 1);

  insert into public.customer_account_members(account_id,user_id,role,status,created_by)
  values (v_account_id,p_admin_user_id,'account_owner','active',auth.uid());

  return jsonb_build_object(
    'ok',true,
    'account_id',v_account_id,
    'account_owner_user_id',p_admin_user_id,
    'max_organizations',1,
    'max_stores',v_store_quota,
    'max_servers',1,
    'max_registers',1,
    'max_terminals',1
  );
end;
$function$;
revoke all on function public.pos_create_customer_account(text,uuid,integer) from public, anon;
grant execute on function public.pos_create_customer_account(text,uuid,integer) to authenticated;

create or replace function public.pos_list_customer_accounts_for_founder_v2()
returns table(
  account_id uuid,
  account_name text,
  account_status text,
  account_created_at timestamptz,
  license_id uuid,
  license_status text,
  max_stores integer,
  max_servers integer,
  max_registers integer,
  max_terminals integer,
  starts_at timestamptz,
  expires_at timestamptz,
  organization_id uuid,
  organization_name text,
  store_count bigint,
  admin_count bigint
)
language plpgsql stable security definer
set search_path = ''
as $function$
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode='42501';
  end if;
  return query
  select a.id,a.name,a.status,a.created_at,
         l.id,l.status,l.max_stores,l.max_servers,l.max_registers,l.max_terminals,
         l.starts_at,l.expires_at,o.id,o.name,
         (select count(*) from public.stores s where s.organization_id=o.id and s.status='active' and s.deleted_at is null),
         (select count(*) from public.customer_account_members m
          where m.account_id=a.id and m.role='account_admin' and m.status='active')
  from public.customer_accounts a
  left join lateral (
    select x.id,x.status,x.max_stores,x.max_servers,x.max_registers,x.max_terminals,x.starts_at,x.expires_at
    from public.customer_account_licenses x
    where x.account_id=a.id
    order by x.created_at desc,x.id desc
    limit 1
  ) l on true
  left join public.organizations o on o.customer_account_id=a.id
  order by a.created_at desc,a.id;
end;
$function$;
revoke all on function public.pos_list_customer_accounts_for_founder_v2() from public,anon;
grant execute on function public.pos_list_customer_accounts_for_founder_v2() to authenticated;

create or replace function public.pos_manage_customer_account_license_v2(
  p_account_id uuid,
  p_max_stores integer,
  p_max_servers integer,
  p_max_registers integer,
  p_max_terminals integer,
  p_license_status text,
  p_starts_at timestamptz,
  p_expires_at timestamptz,
  p_account_status text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_account public.customer_accounts%rowtype;
  v_license public.customer_account_licenses%rowtype;
  v_store_count integer;
  v_before jsonb;
  v_after jsonb;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode='42501';
  end if;
  if p_account_id is null
     or p_max_stores not between 1 and 10000
     or p_max_servers not between 1 and 10000
     or p_max_registers not between 1 and 100000
     or p_max_terminals not between 1 and 100000
     or p_license_status not in ('active','suspended','expired')
     or p_account_status not in ('active','suspended','cancelled')
     or p_starts_at is null
     or (p_expires_at is not null and p_expires_at<=p_starts_at) then
    raise exception 'invalid_customer_account_license' using errcode='22023';
  end if;

  select * into v_account from public.customer_accounts a
  where a.id=p_account_id for update;
  if not found then raise exception 'customer_account_not_found' using errcode='P0002'; end if;

  select * into v_license from public.customer_account_licenses l
  where l.account_id=p_account_id
  order by l.created_at desc,l.id desc limit 1 for update;

  select count(*)::integer into v_store_count
  from public.stores s
  join public.organizations o on o.id=s.organization_id
  where o.customer_account_id=p_account_id and s.status='active' and s.deleted_at is null;
  if p_max_stores<v_store_count then
    raise exception 'store_quota_below_current_usage:%',v_store_count using errcode='23514';
  end if;

  v_before:=jsonb_build_object(
    'account_status',v_account.status,
    'license_status',v_license.status,
    'max_stores',v_license.max_stores,
    'max_servers',v_license.max_servers,
    'max_registers',v_license.max_registers,
    'max_terminals',v_license.max_terminals,
    'starts_at',v_license.starts_at,
    'expires_at',v_license.expires_at
  );

  update public.customer_accounts set status=p_account_status,updated_at=now()
  where id=p_account_id;

  if v_license.id is null then
    insert into public.customer_account_licenses(
      account_id,max_organizations,max_stores,max_servers,max_registers,max_terminals,status,starts_at,expires_at
    ) values (
      p_account_id,1,p_max_stores,p_max_servers,p_max_registers,p_max_terminals,p_license_status,p_starts_at,p_expires_at
    ) returning * into v_license;
  else
    update public.customer_account_licenses
    set max_organizations=1,
        max_stores=p_max_stores,
        max_servers=p_max_servers,
        max_registers=p_max_registers,
        max_terminals=p_max_terminals,
        status=p_license_status,
        starts_at=p_starts_at,
        expires_at=p_expires_at,
        updated_at=now()
    where id=v_license.id returning * into v_license;
  end if;

  v_after:=jsonb_build_object(
    'account_status',p_account_status,
    'license_status',v_license.status,
    'max_organizations',1,
    'max_stores',v_license.max_stores,
    'max_servers',v_license.max_servers,
    'max_registers',v_license.max_registers,
    'max_terminals',v_license.max_terminals,
    'starts_at',v_license.starts_at,
    'expires_at',v_license.expires_at,
    'store_count',v_store_count
  );
  insert into private.customer_account_audit_events(account_id,actor_uid,action,before_data,after_data)
  values(p_account_id,auth.uid(),'customer_account.license_updated',v_before,v_after);

  return jsonb_build_object(
    'ok',true,'account_id',p_account_id,'account_status',p_account_status,
    'license_id',v_license.id,'license_status',v_license.status,
    'max_organizations',1,'max_stores',v_license.max_stores,
    'max_servers',v_license.max_servers,'max_registers',v_license.max_registers,
    'max_terminals',v_license.max_terminals,'starts_at',v_license.starts_at,
    'expires_at',v_license.expires_at,'store_count',v_store_count
  );
end;
$function$;
revoke all on function public.pos_manage_customer_account_license_v2(uuid,integer,integer,integer,integer,text,timestamptz,timestamptz,text) from public,anon;
grant execute on function public.pos_manage_customer_account_license_v2(uuid,integer,integer,integer,integer,text,timestamptz,timestamptz,text) to authenticated;

create or replace function public.pos_create_account_store(
  p_account_id uuid,
  p_store_name text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_org_id uuid;
  v_store_id uuid;
  v_store_count integer;
  v_store_limit integer;
  v_code text;
begin
  if auth.uid() is null or not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode='42501';
  end if;
  if length(btrim(coalesce(p_store_name,''))) not between 2 and 120 then
    raise exception 'invalid_store_name' using errcode='22023';
  end if;

  perform 1 from public.customer_accounts a
  where a.id=p_account_id and a.status='active'
  for update;
  if not found then raise exception 'customer_account_not_found_or_inactive' using errcode='P0002'; end if;

  select o.id into v_org_id from public.organizations o
  where o.customer_account_id=p_account_id and o.deleted_at is null
  limit 1 for update;
  if v_org_id is null then raise exception 'customer_account_organization_required' using errcode='23514'; end if;

  select l.max_stores into v_store_limit
  from public.customer_account_licenses l
  join public.customer_accounts a on a.id=l.account_id
  where l.account_id=p_account_id and l.status='active' and a.status='active'
    and l.starts_at<=now() and (l.expires_at is null or l.expires_at>now())
  order by l.created_at desc,l.id desc limit 1 for update of l;
  if v_store_limit is null then raise exception 'active_account_license_required' using errcode='42501'; end if;

  select count(*)::integer into v_store_count
  from public.stores s where s.organization_id=v_org_id and s.status='active' and s.deleted_at is null;
  if v_store_count>=v_store_limit then raise exception 'store_quota_exceeded' using errcode='23514'; end if;

  v_code:='S-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.stores(organization_id,code,name,currency,timezone)
  select v_org_id,v_code,btrim(p_store_name),o.default_currency,o.timezone
  from public.organizations o where o.id=v_org_id
  returning id into v_store_id;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org_id,auth.uid()::text,'store.created','store',v_store_id,
    jsonb_build_object('store_id',v_store_id,'name',btrim(p_store_name),'customer_account_id',p_account_id));

  return jsonb_build_object('ok',true,'organization_id',v_org_id,'store_id',v_store_id,'store_code',v_code,
    'store_count',v_store_count+1,'store_limit',v_store_limit);
end;
$function$;
revoke all on function public.pos_create_account_store(uuid,text) from public,anon;
grant execute on function public.pos_create_account_store(uuid,text) to authenticated;

create or replace function public.pos_create_store_register(
  p_organization_id uuid,
  p_store_id uuid,
  p_register_name text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_account_id uuid;
  v_limit integer;
  v_count integer;
  v_register_id uuid;
  v_code text;
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode='42501'; end if;
  if length(btrim(coalesce(p_register_name,''))) not between 2 and 80 then
    raise exception 'invalid_register_name' using errcode='22023';
  end if;
  select o.customer_account_id into v_account_id
  from public.organizations o join public.stores s on s.organization_id=o.id
  where o.id=p_organization_id and s.id=p_store_id and s.status='active' and s.deleted_at is null
    and o.deleted_at is null;
  if v_account_id is null or not private.has_customer_account_role(v_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode='42501';
  end if;

  select l.max_registers into v_limit
  from public.customer_account_licenses l
  where l.account_id=v_account_id and l.status='active'
    and l.starts_at<=now() and (l.expires_at is null or l.expires_at>now())
  order by l.created_at desc,l.id desc limit 1 for update;
  if v_limit is null then raise exception 'active_account_license_required' using errcode='42501'; end if;

  select count(*)::integer into v_count
  from public.registers r where r.organization_id=p_organization_id and r.status='active';
  if v_count>=v_limit then raise exception 'register_quota_exceeded' using errcode='23514'; end if;

  v_code:='POS-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.registers(organization_id,store_id,code,name)
  values(p_organization_id,p_store_id,v_code,btrim(p_register_name))
  returning id into v_register_id;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(p_organization_id,auth.uid()::text,'register.created','register',v_register_id,
    jsonb_build_object('register_id',v_register_id,'store_id',p_store_id,'name',btrim(p_register_name)));

  return jsonb_build_object('ok',true,'register_id',v_register_id,'register_code',v_code,
    'register_count',v_count+1,'register_limit',v_limit);
end;
$function$;
revoke all on function public.pos_create_store_register(uuid,uuid,text) from public,anon;
grant execute on function public.pos_create_store_register(uuid,uuid,text) to authenticated;
