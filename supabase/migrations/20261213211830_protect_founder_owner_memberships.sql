-- Preserve Founder-controlled organization Owner memberships when account admins
-- are added across all organizations in a customer account.
create or replace function private.guard_organization_owner_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not private.is_system_owner() then
    if new.role = 'owner' then
      raise exception 'organization_owner_assignment_founder_only' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and old.role = 'owner' and new.role <> 'owner' then
      raise exception 'organization_owner_demotion_founder_only' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_organization_owner_role() from public, anon, authenticated;

-- Adding an account administrator must not demote a protected Owner membership.
-- The account-level membership is granted independently; an existing Owner row is
-- deliberately left unchanged.
create or replace function public.pos_add_customer_account_admin_by_email(
  p_account_id uuid,
  p_admin_email text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
  v_org_count integer;
begin
  if not private.has_customer_account_role(p_account_id,array['account_admin']::text[]) then
    raise exception 'account_admin_required' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_admin_email,''))) < 5 or position('@' in p_admin_email) < 2 then
    raise exception 'invalid_account_admin_email' using errcode = '22023';
  end if;
  select u.id into v_admin_id
  from auth.users u
  where lower(u.email)=lower(btrim(p_admin_email))
    and u.email_confirmed_at is not null
    and u.deleted_at is null
  limit 1;
  if v_admin_id is null then
    raise exception 'confirmed_account_admin_user_not_found' using errcode = 'P0002';
  end if;

  insert into public.customer_account_members(account_id,user_id,role,status,created_by)
  values (p_account_id,v_admin_id,'account_admin','active',auth.uid())
  on conflict (account_id,user_id) do update
    set role='account_admin',status='active',updated_at=now();

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
  )
  select o.id,u.id::text,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email),
         'admin','active',now(),true
  from public.organizations o
  join auth.users u on u.id=v_admin_id
  where o.customer_account_id=p_account_id and o.deleted_at is null
  on conflict (organization_id,firebase_uid) do update
    set email=excluded.email,
        display_name=excluded.display_name,
        status='active',
        is_active=true,
        updated_at=now()
    where public.organization_members.role <> 'owner';

  get diagnostics v_org_count = row_count;

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  select o.id,auth.uid()::text,'customer_account.admin_added','customer_account_member',v_admin_id,
         jsonb_build_object('account_id',p_account_id,'admin_user_id',v_admin_id,'email',lower(btrim(p_admin_email)))
  from public.organizations o
  where o.customer_account_id=p_account_id and o.deleted_at is null;

  return jsonb_build_object(
    'ok',true,
    'account_id',p_account_id,
    'admin_user_id',v_admin_id,
    'organizations_updated',v_org_count
  );
end;
$function$;
revoke all on function public.pos_add_customer_account_admin_by_email(uuid,text) from public, anon;
grant execute on function public.pos_add_customer_account_admin_by_email(uuid,text) to authenticated;
