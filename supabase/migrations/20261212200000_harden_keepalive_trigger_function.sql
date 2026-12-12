create or replace function public.keepalive_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from public.keepalive_pings
  where id in (
    select id
    from public.keepalive_pings
    order by id desc
    offset 200
  );
  return null;
end;
$$;

revoke all on function public.keepalive_cap() from public, anon, authenticated;
