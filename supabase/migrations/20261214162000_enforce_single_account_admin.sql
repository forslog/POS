-- Enforce exactly one account-wide administrator in single_admin mode.
drop index if exists public.customer_account_admin_account_scope_unique;
create unique index customer_account_admin_account_scope_unique
  on public.customer_account_members(account_id)
  where role='account_admin' and organization_id is null;

create or replace function public.pos_add_customer_account_admin_by_email(
  p_account_id uuid,
  p_admin_email text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
  v_previous_admin_id uuid;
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

  select user_id into v_previous_admin_id
  from public.customer_account_members
  where account_id=p_account_id and role='account_admin' and organization_id is null
  for update;

  if v_previous_admin_id is not null and v_previous_admin_id <> v_admin_id then
    update public.organization_members om
    set status='revoked',is_active=false,updated_at=now()
    from public.organizations o
    where o.id=om.organization_id and o.customer_account_id=p_account_id
      and om.firebase_uid=v_previous_admin_id::text and om.role='admin';
  end if;

  insert into public.customer_account_members(account_id,user_id,role,status,organization_id,created_by)
  values (p_account_id,v_admin_id,'account_admin','active',null,auth.uid())
  on conflict (account_id) where role='account_admin' and organization_id is null
  do update set user_id=excluded.user_id,status='active',updated_at=now(),created_by=auth.uid();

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
           'previous_admin_user_id',v_previous_admin_id,'email',lower(btrim(p_admin_email)),
           'admin_mode',v_mode)
  from public.organizations o where o.customer_account_id=p_account_id;

  return jsonb_build_object('ok',true,'account_id',p_account_id,'admin_user_id',v_admin_id,
    'previous_admin_user_id',v_previous_admin_id,'organizations_updated',v_org_count,'admin_mode',v_mode);
end;
$function$;
revoke all on function public.pos_add_customer_account_admin_by_email(uuid,text) from public, anon;
grant execute on function public.pos_add_customer_account_admin_by_email(uuid,text) to authenticated;
