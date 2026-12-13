-- All application mutations must pass through validated SECURITY DEFINER RPCs.
-- The web clients only read public-schema tables directly; source audit found no
-- authenticated-callable SECURITY INVOKER function that performs table DML.
revoke insert, update, delete, truncate, references, trigger, maintain
on all tables in schema public
from authenticated;

revoke all privileges on all sequences in schema public from authenticated;

alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger, maintain
  on tables from authenticated;
alter default privileges for role postgres in schema public
  revoke all privileges on sequences from authenticated;
