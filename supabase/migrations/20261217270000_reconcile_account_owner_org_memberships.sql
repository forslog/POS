-- Allow only the authenticated account_owner to bootstrap/promote their own
-- organization membership. Demotion, deletion and transfer remain Founder-only.
create or replace function private.guard_organization_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_owner_bootstrap_allowed boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.role = 'owner' and not private.is_system_owner() then
      select exists (
        select 1 from public.organizations o
        where o.id=new.organization_id
          and o.owner_uid=auth.uid()::text
          and o.customer_account_id is not null
          and new.firebase_uid=auth.uid()::text
          and private.has_customer_account_role(o.customer_account_id,array['account_owner']::text[])
      ) into v_owner_bootstrap_allowed;
      if not v_owner_bootstrap_allowed then
        raise exception 'organization_owner_membership_protected' using errcode='42501';
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.role = 'owner' and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected' using errcode='42501';
    end if;
    if new.role = 'owner' and not private.is_system_owner() then
      select exists (
        select 1 from public.organizations o
        where o.id=new.organization_id
          and o.owner_uid=auth.uid()::text
          and o.customer_account_id is not null
          and old.firebase_uid=auth.uid()::text
          and new.firebase_uid=auth.uid()::text
          and private.has_customer_account_role(o.customer_account_id,array['account_owner']::text[])
      ) into v_owner_bootstrap_allowed;
      if not v_owner_bootstrap_allowed then
        raise exception 'organization_owner_membership_protected' using errcode='42501';
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.role = 'owner' and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected' using errcode='42501';
    end if;
    return old;
  end if;

  raise exception 'unsupported_membership_operation';
end;
$function$;
revoke all on function private.guard_organization_owner_membership() from public,anon,authenticated;

create or replace function private.guard_organization_owner_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_owner_bootstrap_allowed boolean := false;
begin
  if not private.is_system_owner() then
    if tg_op='INSERT' and new.role='owner' then
      select exists (
        select 1 from public.organizations o
        where o.id=new.organization_id
          and o.owner_uid=auth.uid()::text
          and o.customer_account_id is not null
          and new.firebase_uid=auth.uid()::text
          and private.has_customer_account_role(o.customer_account_id,array['account_owner']::text[])
      ) into v_owner_bootstrap_allowed;
      if not v_owner_bootstrap_allowed then
        raise exception 'organization_owner_assignment_founder_only' using errcode='42501';
      end if;
    elsif tg_op='UPDATE' then
      if new.role='owner' then
        select exists (
          select 1 from public.organizations o
          where o.id=new.organization_id
            and o.owner_uid=auth.uid()::text
            and o.customer_account_id is not null
            and old.firebase_uid=auth.uid()::text
            and new.firebase_uid=auth.uid()::text
            and private.has_customer_account_role(o.customer_account_id,array['account_owner']::text[])
        ) into v_owner_bootstrap_allowed;
        if not v_owner_bootstrap_allowed then
          raise exception 'organization_owner_assignment_founder_only' using errcode='42501';
        end if;
      end if;
      if old.role='owner' and new.role<>'owner' then
        raise exception 'organization_owner_demotion_founder_only' using errcode='42501';
      end if;
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_organization_owner_role() from public,anon,authenticated;

-- Reconcile missing or non-Owner memberships only when the account owner is
-- the immutable organization owner. Never reassign an existing different owner.
insert into public.organization_members(
  organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
)
select o.id,u.id::text,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email),
       'owner','active',now(),true
from public.customer_account_members m
join public.customer_accounts a on a.id=m.account_id and a.status='active'
join public.organizations o on o.customer_account_id=a.id and o.deleted_at is null and o.status='active'
join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null and u.deleted_at is null
where m.role='account_owner' and m.status='active' and o.owner_uid=u.id::text
on conflict (organization_id,firebase_uid) do update
set role='owner',status='active',is_active=true,updated_at=now()
where public.organization_members.role<>'owner';
