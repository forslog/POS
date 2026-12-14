-- Explicit commercial account ownership and administrator scope.
-- This is an additive schema change; it does not restore or create customer data.

alter table public.customer_accounts
  add column if not exists admin_mode text not null default 'single_admin';

alter table public.customer_accounts
  drop constraint if exists customer_accounts_admin_mode_check;
alter table public.customer_accounts
  add constraint customer_accounts_admin_mode_check
  check (admin_mode in ('single_admin', 'per_organization'));

alter table public.customer_account_members
  drop constraint if exists customer_account_members_role_check;
alter table public.customer_account_members
  add constraint customer_account_members_role_check
  check (role in ('account_owner', 'account_admin'));

alter table public.customer_account_members
  add column if not exists organization_id uuid null
  references public.organizations(id) on delete cascade;

-- An account owner is unique per account. An administrator is scoped either to
-- the whole account (single_admin) or to one organization (per_organization).
alter table public.customer_account_members
  drop constraint if exists customer_account_members_account_id_user_id_key;

create unique index if not exists customer_account_owner_unique
  on public.customer_account_members(account_id)
  where role = 'account_owner';

create unique index if not exists customer_account_admin_account_scope_unique
  on public.customer_account_members(account_id, user_id)
  where role = 'account_admin' and organization_id is null;

create unique index if not exists customer_account_admin_org_scope_unique
  on public.customer_account_members(account_id, organization_id)
  where role = 'account_admin' and organization_id is not null;

create index if not exists customer_account_members_org_scope_idx
  on public.customer_account_members(organization_id, status)
  where organization_id is not null;

comment on column public.customer_accounts.admin_mode is
  'single_admin: account-wide administrator; per_organization: administrators are assigned separately to each organization.';
comment on column public.customer_account_members.organization_id is
  'NULL for account-wide membership; required for per-organization account_admin membership.';
