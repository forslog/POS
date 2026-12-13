-- Correct the system-owner identity to the confirmed POS Auth account.
-- The email claim and the persisted, confirmed auth.users row must both match.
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
    and (select auth.jwt() ->> 'email') = 'connacri@gmail.com'
    and exists (
      select 1
      from auth.users u
      where u.id = auth.uid()
        and lower(u.email) = 'connacri@gmail.com'
        and u.email_confirmed_at is not null
        and u.deleted_at is null
    ),
    false
  );
$function$;
