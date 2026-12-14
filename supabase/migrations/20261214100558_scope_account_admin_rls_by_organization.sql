-- Enforce the distinction between account-wide and organization-scoped administrators.
create or replace function private.has_customer_account_role(
  p_account_id uuid,
  p_roles text[] default null
) returns boolean
language sql stable security definer
set search_path = ''
as $function$
  select coalesce(
    auth.uid() is not null
    and exists (
      select 1
      from public.customer_account_members m
      join public.customer_accounts a on a.id = m.account_id
      where m.account_id = p_account_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and a.status = 'active'
        and m.organization_id is null
        and (
          p_roles is null
          or m.role = any(p_roles)
          or (m.role = 'account_owner' and 'account_admin' = any(p_roles))
        )
    ),
    false
  );
$function$;
revoke all on function private.has_customer_account_role(uuid,text[]) from public, anon;
grant execute on function private.has_customer_account_role(uuid,text[]) to authenticated;

create or replace function private.has_customer_account_organization_role(
  p_account_id uuid,
  p_organization_id uuid,
  p_roles text[] default null
) returns boolean
language sql stable security definer
set search_path = ''
as $function$
  select coalesce(
    auth.uid() is not null
    and exists (
      select 1
      from public.customer_account_members m
      join public.customer_accounts a on a.id = m.account_id
      where m.account_id = p_account_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and a.status = 'active'
        and (
          m.role = 'account_owner'
          or (m.role = 'account_admin' and (m.organization_id is null or m.organization_id = p_organization_id))
        )
        and (
          p_roles is null
          or m.role = any(p_roles)
          or (m.role = 'account_owner' and 'account_admin' = any(p_roles))
        )
    ),
    false
  );
$function$;
revoke all on function private.has_customer_account_organization_role(uuid,uuid,text[]) from public, anon;
grant execute on function private.has_customer_account_organization_role(uuid,uuid,text[]) to authenticated;

drop policy if exists customer_accounts_select_member on public.customer_accounts;
create policy customer_accounts_select_member on public.customer_accounts
for select to authenticated
using (private.is_system_owner() or private.has_customer_account_role(id,array['account_owner','account_admin']::text[]));

drop policy if exists customer_account_members_select_scope on public.customer_account_members;
create policy customer_account_members_select_scope on public.customer_account_members
for select to authenticated
using (private.is_system_owner() or private.has_customer_account_role(account_id,array['account_owner','account_admin']::text[]));

drop policy if exists customer_account_licenses_select_scope on public.customer_account_licenses;
create policy customer_account_licenses_select_scope on public.customer_account_licenses
for select to authenticated
using (private.is_system_owner() or private.has_customer_account_role(account_id,array['account_owner','account_admin']::text[]));

drop policy if exists organizations_select_member on public.organizations;
create policy organizations_select_member on public.organizations
for select to authenticated
using (
  (select private.has_org_role(organizations.id,null::text[]))
  or (customer_account_id is not null and
      (select private.has_customer_account_organization_role(customer_account_id,organizations.id,null::text[])))
);

drop policy if exists organizations_update_admin on public.organizations;
create policy organizations_update_admin on public.organizations
for update to authenticated
using (
  (select private.has_org_role(organizations.id,array['owner','admin']::text[]))
  or (customer_account_id is not null and
      (select private.has_customer_account_organization_role(customer_account_id,organizations.id,array['account_owner','account_admin']::text[])))
)
with check (
  (select private.has_org_role(organizations.id,array['owner','admin']::text[]))
  or (customer_account_id is not null and
      (select private.has_customer_account_organization_role(customer_account_id,organizations.id,array['account_owner','account_admin']::text[])))
);

drop policy if exists members_select_self_or_admin on public.organization_members;
create policy members_select_self_or_admin on public.organization_members
for select to authenticated
using (
  firebase_uid = (select (auth.jwt()->>'sub'))
  or (select private.has_org_role(organization_members.organization_id,array['owner','admin']::text[]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id
      and o.customer_account_id is not null
      and (select private.has_customer_account_organization_role(o.customer_account_id,o.id,array['account_owner','account_admin']::text[]))
  )
);

drop policy if exists members_insert_admin on public.organization_members;
create policy members_insert_admin on public.organization_members
for insert to authenticated
with check (
  (select private.has_org_role(organization_members.organization_id,array['owner','admin']::text[]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id
      and o.customer_account_id is not null
      and (select private.has_customer_account_organization_role(o.customer_account_id,o.id,array['account_owner','account_admin']::text[]))
  )
);

drop policy if exists members_update_admin on public.organization_members;
create policy members_update_admin on public.organization_members
for update to authenticated
using (
  (select private.has_org_role(organization_members.organization_id,array['owner','admin']::text[]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id
      and o.customer_account_id is not null
      and (select private.has_customer_account_organization_role(o.customer_account_id,o.id,array['account_owner','account_admin']::text[]))
  )
)
with check (
  (select private.has_org_role(organization_members.organization_id,array['owner','admin']::text[]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id
      and o.customer_account_id is not null
      and (select private.has_customer_account_organization_role(o.customer_account_id,o.id,array['account_owner','account_admin']::text[]))
  )
);

drop policy if exists members_delete_owner on public.organization_members;
create policy members_delete_owner on public.organization_members
for delete to authenticated
using (
  (select private.has_org_role(organization_members.organization_id,array['owner']::text[]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id
      and o.customer_account_id is not null
      and (select private.has_customer_account_organization_role(o.customer_account_id,o.id,array['account_owner','account_admin']::text[]))
  )
);
