-- Supabase Auth migration: preserve legacy Firebase identifiers while binding memberships
-- to the authenticated Supabase UUID. No existing rows or identifiers are deleted.

alter table public.organization_members
  add column if not exists supabase_user_id uuid references auth.users(id) on delete cascade;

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

drop policy if exists organizations_read_member on public.organizations;
create policy organizations_read_member
  on public.organizations
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.organization_members m
      where m.organization_id = organizations.id
        and m.supabase_user_id = (select auth.uid())
        and m.is_active = true
    )
  );

create or replace function public.bootstrap_organization(p_name text)
returns uuid
language plpgsql
security definer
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

  -- Serialize bootstrap attempts for the same identity to prevent duplicate owners.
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

  insert into public.organizations (name)
  values (v_name)
  returning id into v_organization_id;

  -- firebase_uid is retained and populated for compatibility with legacy schema
  -- policies and historical records. Supabase UUID is the authoritative identity.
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
