-- Permit only the verified customer-account Owner to bootstrap their own
-- organization Owner membership. All later owner-role changes remain Founder-only.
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
        select 1
        from public.organizations o
        where o.id=new.organization_id
          and o.owner_uid=auth.uid()::text
          and o.customer_account_id is not null
          and new.firebase_uid=auth.uid()::text
          and private.has_customer_account_role(o.customer_account_id,array['account_owner']::text[])
      ) into v_owner_bootstrap_allowed;
      if not v_owner_bootstrap_allowed then
        raise exception 'organization_owner_membership_protected'
          using errcode = '42501';
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if (old.role = 'owner' or new.role = 'owner') and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.role = 'owner' and not private.is_system_owner() then
      raise exception 'organization_owner_membership_protected'
        using errcode = '42501';
    end if;
    return old;
  end if;

  raise exception 'unsupported_membership_operation';
end;
$function$;
revoke all on function private.guard_organization_owner_membership() from public,anon,authenticated;
