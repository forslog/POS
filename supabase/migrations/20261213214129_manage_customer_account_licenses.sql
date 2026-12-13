create table if not exists private.customer_account_audit_events (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.customer_accounts(id) on delete restrict,
  actor_uid uuid not null references auth.users(id) on delete restrict,
  action text not null,
  before_data jsonb not null default '{}'::jsonb,
  after_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table private.customer_account_audit_events enable row level security;
revoke all on table private.customer_account_audit_events from public,anon,authenticated,service_role;
create index if not exists customer_account_audit_events_account_created_idx
  on private.customer_account_audit_events(account_id,created_at desc);

create or replace function public.pos_list_customer_accounts_for_founder()
returns table(
  account_id uuid,
  account_name text,
  account_status text,
  account_created_at timestamptz,
  license_id uuid,
  license_status text,
  max_organizations integer,
  starts_at timestamptz,
  expires_at timestamptz,
  organization_count bigint,
  admin_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode='42501';
  end if;
  return query
  select a.id,a.name,a.status,a.created_at,
         l.id,l.status,l.max_organizations,l.starts_at,l.expires_at,
         (select count(*) from public.organizations o where o.customer_account_id=a.id),
         (select count(*) from public.customer_account_members m
          where m.account_id=a.id and m.role='account_admin' and m.status='active')
  from public.customer_accounts a
  left join lateral (
    select x.id,x.status,x.max_organizations,x.starts_at,x.expires_at
    from public.customer_account_licenses x
    where x.account_id=a.id
    order by x.created_at desc,x.id desc
    limit 1
  ) l on true
  order by a.created_at desc,a.id;
end;
$function$;
revoke all on function public.pos_list_customer_accounts_for_founder() from public,anon;
grant execute on function public.pos_list_customer_accounts_for_founder() to authenticated;

create or replace function public.pos_manage_customer_account_license(
  p_account_id uuid,
  p_max_organizations integer,
  p_license_status text,
  p_starts_at timestamptz,
  p_expires_at timestamptz,
  p_account_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_account public.customer_accounts%rowtype;
  v_license public.customer_account_licenses%rowtype;
  v_org_count integer;
  v_before jsonb;
  v_after jsonb;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode='42501';
  end if;
  if p_account_id is null
     or p_max_organizations is null or p_max_organizations<1 or p_max_organizations>10000
     or p_license_status not in ('active','suspended','expired')
     or p_account_status not in ('active','suspended','cancelled')
     or p_starts_at is null
     or (p_expires_at is not null and p_expires_at<=p_starts_at) then
    raise exception 'invalid_customer_account_license' using errcode='22023';
  end if;

  select * into v_account
  from public.customer_accounts a
  where a.id=p_account_id
  for update;
  if not found then raise exception 'customer_account_not_found' using errcode='P0002'; end if;

  select * into v_license
  from public.customer_account_licenses l
  where l.account_id=p_account_id
  order by l.created_at desc,l.id desc
  limit 1
  for update;

  select count(*)::integer into v_org_count
  from public.organizations o
  where o.customer_account_id=p_account_id;
  if p_max_organizations<v_org_count then
    raise exception 'organization_quota_below_current_usage:%',v_org_count using errcode='23514';
  end if;

  v_before:=jsonb_build_object(
    'account_status',v_account.status,
    'license_status',v_license.status,
    'max_organizations',v_license.max_organizations,
    'starts_at',v_license.starts_at,
    'expires_at',v_license.expires_at
  );

  update public.customer_accounts
  set status=p_account_status,updated_at=now()
  where id=p_account_id;

  if v_license.id is null then
    insert into public.customer_account_licenses(account_id,max_organizations,status,starts_at,expires_at)
    values(p_account_id,p_max_organizations,p_license_status,p_starts_at,p_expires_at)
    returning * into v_license;
  else
    update public.customer_account_licenses
    set max_organizations=p_max_organizations,
        status=p_license_status,
        starts_at=p_starts_at,
        expires_at=p_expires_at,
        updated_at=now()
    where id=v_license.id
    returning * into v_license;
  end if;

  v_after:=jsonb_build_object(
    'account_status',p_account_status,
    'license_status',v_license.status,
    'max_organizations',v_license.max_organizations,
    'starts_at',v_license.starts_at,
    'expires_at',v_license.expires_at,
    'organization_count',v_org_count
  );

  insert into private.customer_account_audit_events(account_id,actor_uid,action,before_data,after_data)
  values(p_account_id,auth.uid(),'customer_account.license_updated',v_before,v_after);

  return jsonb_build_object(
    'ok',true,'account_id',p_account_id,'account_status',p_account_status,
    'license_id',v_license.id,'license_status',v_license.status,
    'max_organizations',v_license.max_organizations,'starts_at',v_license.starts_at,
    'expires_at',v_license.expires_at,'organization_count',v_org_count
  );
end;
$function$;
revoke all on function public.pos_manage_customer_account_license(uuid,integer,text,timestamptz,timestamptz,text) from public,anon;
grant execute on function public.pos_manage_customer_account_license(uuid,integer,text,timestamptz,timestamptz,text) to authenticated;
