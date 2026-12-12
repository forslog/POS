-- Supabase Auth migration: preserve legacy Firebase identifiers while binding memberships
-- to the authenticated Supabase UUID. No existing rows or identifiers are deleted.

alter table public.organization_members
  add column if not exists supabase_user_id uuid references auth.users(id) on delete cascade;

alter table public.organizations
  add column if not exists created_by uuid references auth.users(id) on delete restrict;

create unique index if not exists organization_members_org_supabase_user_uidx
  on public.organization_members (organization_id, supabase_user_id)
  where supabase_user_id is not null;

create index if not exists organization_members_supabase_user_active_idx
  on public.organization_members (supabase_user_id, is_active)
  where supabase_user_id is not null and is_active = true;

drop policy if exists organization_members_read_own on public.organization_members;
create policy organization_members_read_own
  on public.organization_members
  for select
  to authenticated
  using (supabase_user_id = (select auth.uid()));

-- A private helper avoids recursive RLS evaluation between organizations
-- and organization_members. It reveals only a boolean for the current caller.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create or replace function private.is_organization_creator(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $
  select auth.uid() is not null
    and exists (
      select 1
      from public.organizations o
      where o.id = p_organization_id
        and o.created_by = auth.uid()
    );
$;

revoke all on function private.is_organization_creator(uuid) from public;
revoke all on function private.is_organization_creator(uuid) from anon;
grant execute on function private.is_organization_creator(uuid) to authenticated;

drop policy if exists organization_members_insert_owner on public.organization_members;
create policy organization_members_insert_owner
  on public.organization_members
  for insert
  to authenticated
  with check (
    supabase_user_id = (select auth.uid())
    and role = 'owner'
    and is_active = true
    and (select private.is_organization_creator(organization_id))
  );

drop policy if exists organizations_read_member on public.organizations;
drop policy if exists organizations_read_creator on public.organizations;
create policy organizations_read_member
  on public.organizations
  for select
  to authenticated
  using (
    created_by = (select auth.uid())
    or exists (
      select 1
      from public.organization_members m
      where m.organization_id = organizations.id
        and m.supabase_user_id = (select auth.uid())
        and m.is_active = true
    )
  );

drop policy if exists organizations_insert_creator on public.organizations;
create policy organizations_insert_creator
  on public.organizations
  for insert
  to authenticated
  with check (created_by = (select auth.uid()));

grant select, insert on public.organizations to authenticated;
grant select, insert on public.organization_members to authenticated;

-- SECURITY INVOKER is intentional: this function must obey RLS. The policies
-- above allow only the caller to create an organization owned by that caller.
create or replace function public.bootstrap_organization(p_name text)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_display_name text;
  v_organization_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Organization name must contain between 2 and 120 characters'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 0));

  if exists (
    select 1 from public.organization_members
    where supabase_user_id = v_user_id and is_active = true
  ) then
    raise exception 'This account already belongs to an active organization'
      using errcode = '23505';
  end if;

  select coalesce(
    nullif(btrim(raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(email, ''), '@', 1), ''),
    'Owner'
  )
  into v_display_name
  from auth.users
  where id = v_user_id;

  insert into public.organizations (name, created_by)
  values (v_name, v_user_id)
  returning id into v_organization_id;

  -- Keep firebase_uid populated for compatibility with historical policies.
  insert into public.organization_members (
    organization_id,
    firebase_uid,
    supabase_user_id,
    display_name,
    role,
    is_active
  )
  values (
    v_organization_id,
    v_user_id::text,
    v_user_id,
    v_display_name,
    'owner',
    true
  );

  return v_organization_id;
end;
$$;

revoke all on function public.bootstrap_organization(text) from public;
revoke all on function public.bootstrap_organization(text) from anon;
grant execute on function public.bootstrap_organization(text) to authenticated;
