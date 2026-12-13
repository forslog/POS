-- Merge account-level predicates into existing organization policies to avoid
-- multiple permissive policies per role/action and retain the existing tenant predicates.
drop policy if exists organizations_select_account_admin on public.organizations;
drop policy if exists organizations_update_account_admin on public.organizations;
drop policy if exists members_select_account_admin on public.organization_members;
drop policy if exists members_insert_account_admin on public.organization_members;
drop policy if exists members_update_account_admin on public.organization_members;
drop policy if exists members_delete_account_admin on public.organization_members;

drop policy if exists organizations_select_member on public.organizations;
create policy organizations_select_member on public.organizations
for select to authenticated
using (
  (select private.has_org_role(organizations.id, null::text[]))
  or (organizations.customer_account_id is not null
    and (select private.has_customer_account_role(organizations.customer_account_id,array['account_admin']::text[])))
);

drop policy if exists organizations_update_admin on public.organizations;
create policy organizations_update_admin on public.organizations
for update to authenticated
using (
  (select private.has_org_role(organizations.id,array['owner'::text,'admin'::text]))
  or (organizations.customer_account_id is not null
    and (select private.has_customer_account_role(organizations.customer_account_id,array['account_admin']::text[])))
)
with check (
  (select private.has_org_role(organizations.id,array['owner'::text,'admin'::text]))
  or (organizations.customer_account_id is not null
    and (select private.has_customer_account_role(organizations.customer_account_id,array['account_admin']::text[])))
);

drop policy if exists members_select_self_or_admin on public.organization_members;
create policy members_select_self_or_admin on public.organization_members
for select to authenticated
using (
  organization_members.firebase_uid = (select auth.jwt() ->> 'sub')
  or (select private.has_org_role(organization_members.organization_id,array['owner'::text,'admin'::text]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id and o.customer_account_id is not null
      and (select private.has_customer_account_role(o.customer_account_id,array['account_admin']::text[]))
  )
);

drop policy if exists members_insert_admin on public.organization_members;
create policy members_insert_admin on public.organization_members
for insert to authenticated
with check (
  (select private.has_org_role(organization_members.organization_id,array['owner'::text,'admin'::text]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id and o.customer_account_id is not null
      and (select private.has_customer_account_role(o.customer_account_id,array['account_admin']::text[]))
  )
);

drop policy if exists members_update_admin on public.organization_members;
create policy members_update_admin on public.organization_members
for update to authenticated
using (
  (select private.has_org_role(organization_members.organization_id,array['owner'::text,'admin'::text]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id and o.customer_account_id is not null
      and (select private.has_customer_account_role(o.customer_account_id,array['account_admin']::text[]))
  )
)
with check (
  (select private.has_org_role(organization_members.organization_id,array['owner'::text,'admin'::text]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id and o.customer_account_id is not null
      and (select private.has_customer_account_role(o.customer_account_id,array['account_admin']::text[]))
  )
);

drop policy if exists members_delete_owner on public.organization_members;
create policy members_delete_owner on public.organization_members
for delete to authenticated
using (
  (select private.has_org_role(organization_members.organization_id,array['owner'::text]))
  or exists (
    select 1 from public.organizations o
    where o.id=organization_members.organization_id and o.customer_account_id is not null
      and (select private.has_customer_account_role(o.customer_account_id,array['account_admin']::text[]))
  )
);
