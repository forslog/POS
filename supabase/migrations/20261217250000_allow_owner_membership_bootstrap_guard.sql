-- Keep owner assignment Founder-only except the initial membership of the
-- authenticated account_owner who owns this account's single organization.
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
    if tg_op = 'INSERT' and new.role = 'owner' then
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
        raise exception 'organization_owner_assignment_founder_only' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' then
      if new.role = 'owner' then
        raise exception 'organization_owner_assignment_founder_only' using errcode = '42501';
      end if;
      if old.role = 'owner' and new.role <> 'owner' then
        raise exception 'organization_owner_demotion_founder_only' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_organization_owner_role() from public,anon,authenticated;
