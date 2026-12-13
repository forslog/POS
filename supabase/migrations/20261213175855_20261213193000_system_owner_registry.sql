-- System Owner is assigned explicitly by a trusted Supabase operator.
-- No email, account name, or user UUID is embedded in application code.
create table if not exists private.system_owners (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table private.system_owners enable row level security;
revoke all on table private.system_owners from public, anon, authenticated, service_role;

create or replace function private.is_system_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    auth.uid() is not null
    and (select auth.jwt() ->> 'sub') = auth.uid()::text
    and exists (
      select 1
      from private.system_owners so
      join auth.users u on u.id = so.user_id
      where so.user_id = auth.uid()
        and u.email_confirmed_at is not null
        and u.deleted_at is null
    ),
    false
  );
$function$;
