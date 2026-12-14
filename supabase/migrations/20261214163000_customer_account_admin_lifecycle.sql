-- Complete the customer-account administrator lifecycle: inspect and revoke assignments.
create or replace function public.pos_list_customer_account_admins(p_account_id uuid)
returns table (
  account_id uuid,
  user_id uuid,
  email text,
  display_name text,
  role text,
  organization_id uuid,
  organization_name text,
  status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode='42501';
  end if;
  return query
  select m.account_id,m.user_id,u.email::text,
    coalesce(nullif(u.raw_user_meta_data->>'full_name',''),u.email)::text,
    m.role,m.organization_id,o.name::text,m.status,m.created_at
  from public.customer_account_members m
  join auth.users u on u.id=m.user_id
  left join public.organizations o on o.id=m.organization_id
  where m.account_id=p_account_id and m.role='account_admin'
  order by m.organization_id nulls first,m.created_at,m.user_id;
end;
$function$;
revoke all on function public.pos_list_customer_account_admins(uuid) from public, anon;
grant execute on function public.pos_list_customer_account_admins(uuid) to authenticated;

create or replace function public.pos_revoke_customer_account_admin(
  p_account_id uuid,
  p_organization_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_mode text;
  v_admin_id uuid;
  v_revoked integer := 0;
begin
  if not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode='42501';
  end if;
  select admin_mode into v_mode
  from public.customer_accounts
  where id=p_account_id and status='active'
  for update;
  if v_mode is null then raise exception 'customer_account_not_found' using errcode='P0002'; end if;

  if v_mode='single_admin' then
    if p_organization_id is not null then
      raise exception 'organization_not_allowed_in_single_admin_mode' using errcode='22023';
    end if;
    select user_id into v_admin_id
    from public.customer_account_members
    where account_id=p_account_id and role='account_admin'
      and organization_id is null and status='active'
    for update;
    if v_admin_id is null then raise exception 'active_account_admin_not_found' using errcode='P0002'; end if;

    update public.customer_account_members
    set status='revoked',updated_at=now()
    where account_id=p_account_id and user_id=v_admin_id
      and role='account_admin' and organization_id is null and status='active';
    get diagnostics v_revoked = row_count;

    update public.organization_members om
    set status='revoked',is_active=false,updated_at=now()
    from public.organizations o
    where o.id=om.organization_id and o.customer_account_id=p_account_id
      and om.firebase_uid=v_admin_id::text and om.role='admin' and om.status='active';
  else
    if p_organization_id is null then
      raise exception 'organization_id_required_for_per_organization_mode' using errcode='22023';
    end if;
    if not exists(select 1 from public.organizations o
      where o.id=p_organization_id and o.customer_account_id=p_account_id) then
      raise exception 'organization_admin_scope_invalid' using errcode='22023';
    end if;
    select user_id into v_admin_id
    from public.customer_account_members
    where account_id=p_account_id and organization_id=p_organization_id
      and role='account_admin' and status='active'
    for update;
    if v_admin_id is null then raise exception 'active_organization_admin_not_found' using errcode='P0002'; end if;

    update public.customer_account_members
    set status='revoked',updated_at=now()
    where account_id=p_account_id and user_id=v_admin_id
      and role='account_admin' and organization_id=p_organization_id and status='active';
    get diagnostics v_revoked = row_count;

    update public.organization_members
    set status='revoked',is_active=false,updated_at=now()
    where organization_id=p_organization_id and firebase_uid=v_admin_id::text
      and role='admin' and status='active';
  end if;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  select o.id,auth.uid()::text,'customer_account.admin_revoked',
    'customer_account_member',v_admin_id,
    jsonb_build_object('account_id',p_account_id,'admin_user_id',v_admin_id,
      'admin_mode',v_mode,'organization_id',p_organization_id)
  from public.organizations o
  where o.customer_account_id=p_account_id
    and (v_mode='single_admin' or o.id=p_organization_id);

  return jsonb_build_object('ok',true,'account_id',p_account_id,
    'admin_user_id',v_admin_id,'admin_mode',v_mode,
    'organization_id',p_organization_id,'memberships_revoked',v_revoked);
end;
$function$;
revoke all on function public.pos_revoke_customer_account_admin(uuid,uuid) from public, anon;
grant execute on function public.pos_revoke_customer_account_admin(uuid,uuid) to authenticated;
