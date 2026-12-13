-- Remove blanket anon access from all application tables. Public catalogue access
-- is provided through the two reviewed storefront RPCs; heartbeat remains insert-only.
revoke all privileges on all tables in schema public from anon;
grant insert on table public.keepalive_pings to anon;

revoke truncate, references, trigger, maintain
on all tables in schema public
from authenticated;

revoke all privileges on all sequences in schema public from anon;

revoke all privileges on all functions in schema public from anon;
grant execute on function public.pos_get_public_storefront(text) to anon;
grant execute on function public.pos_list_public_storefronts() to anon;

alter default privileges for role postgres in schema public
  revoke all privileges on tables from anon;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain on tables from authenticated;
alter default privileges for role postgres in schema public
  revoke all privileges on sequences from anon;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;
