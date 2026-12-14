-- Revoke the previous scoped administrator's local access when replacing an org admin.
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
  v_previous_admin_id uuid;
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

  select user_id into v_previous_admin_id
  from public.customer_account_members
  where account_id=p_account_id and organization_id=p_organization_id
    and role='account_admin'
  for update;

  if v_previous_admin_id is not null and v_previous_admin_id <> v_admin_id then
    update public.organization_members
    set status='revoked',is_active=false,updated_at=now()
    where organization_id=p_organization_id
      and firebase_uid=v_previous_admin_id::text
      and role='admin';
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
      'previous_admin_user_id',v_previous_admin_id,'email',lower(btrim(p_admin_email))));

  return jsonb_build_object('ok',true,'account_id',p_account_id,
    'organization_id',p_organization_id,'admin_user_id',v_admin_id,
    'previous_admin_user_id',v_previous_admin_id);
end;
$function$;
revoke all on function public.pos_assign_customer_account_admin_to_organization(uuid,uuid,text) from public, anon;
grant execute on function public.pos_assign_customer_account_admin_to_organization(uuid,uuid,text) to authenticated;
