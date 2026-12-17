-- Prevent Founder license downgrades below existing active register usage.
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
  v_register_count integer;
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
  select count(*)::integer into v_register_count
  from public.registers r
  join public.organizations o on o.id=r.organization_id
  where o.customer_account_id=p_account_id and r.status='active';
  if p_max_registers<v_register_count then
    raise exception 'register_quota_below_current_usage:%',v_register_count using errcode='23514';
  end if;

  v_before:=jsonb_build_object(
    'account_status',v_account.status,
    'license_status',v_license.status,
    'max_stores',v_license.max_stores,
    'max_servers',v_license.max_servers,
    'max_registers',v_license.max_registers,
    'max_terminals',v_license.max_terminals,
    'register_count',v_register_count,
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
    'store_count',v_store_count,
    'register_count',v_register_count
  );
  insert into private.customer_account_audit_events(account_id,actor_uid,action,before_data,after_data)
  values(p_account_id,auth.uid(),'customer_account.license_updated',v_before,v_after);

  return jsonb_build_object(
    'ok',true,'account_id',p_account_id,'account_status',p_account_status,
    'license_id',v_license.id,'license_status',v_license.status,
    'max_organizations',1,'max_stores',v_license.max_stores,
    'max_servers',v_license.max_servers,'max_registers',v_license.max_registers,
    'max_terminals',v_license.max_terminals,'starts_at',v_license.starts_at,
    'expires_at',v_license.expires_at,'store_count',v_store_count,'register_count',v_register_count
  );
end;
$function$;
revoke all on function public.pos_manage_customer_account_license_v2(uuid,integer,integer,integer,integer,text,timestamptz,timestamptz,text) from public,anon;
grant execute on function public.pos_manage_customer_account_license_v2(uuid,integer,integer,integer,integer,text,timestamptz,timestamptz,text) to authenticated;

