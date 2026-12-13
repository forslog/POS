-- Heartbeat remains callable with its established insert shape, but API roles
-- cannot read, update, delete, truncate, or execute its trigger function.
do $$
declare
  v_policy record;
  v_trigger_security_definer boolean;
begin
  if not has_table_privilege('anon','public.keepalive_pings','INSERT') then
    raise exception 'keepalive_anon_insert_privilege_missing';
  end if;
  if has_table_privilege('authenticated','public.keepalive_pings','INSERT') then
    raise exception 'authenticated_must_not_write_keepalive_directly';
  end if;

  if has_table_privilege('anon','public.keepalive_pings','SELECT')
     or has_table_privilege('anon','public.keepalive_pings','UPDATE')
     or has_table_privilege('anon','public.keepalive_pings','DELETE')
     or has_table_privilege('anon','public.keepalive_pings','TRUNCATE')
     or has_table_privilege('authenticated','public.keepalive_pings','SELECT')
     or has_table_privilege('authenticated','public.keepalive_pings','UPDATE')
     or has_table_privilege('authenticated','public.keepalive_pings','DELETE')
     or has_table_privilege('authenticated','public.keepalive_pings','TRUNCATE') then
    raise exception 'keepalive_api_privilege_excess';
  end if;

  if has_function_privilege('anon','public.keepalive_cap()','EXECUTE')
     or has_function_privilege('authenticated','public.keepalive_cap()','EXECUTE') then
    raise exception 'keepalive_trigger_function_exposed';
  end if;

  select p.prosecdef into v_trigger_security_definer
  from pg_proc p where p.oid='public.keepalive_cap()'::regprocedure;
  if v_trigger_security_definer is distinct from true then
    raise exception 'keepalive_cap_must_be_security_definer';
  end if;

  select policyname,cmd,qual,with_check,roles into v_policy
  from pg_policies
  where schemaname='public' and tablename='keepalive_pings';
  if not found or v_policy.cmd <> 'INSERT' or v_policy.qual is not null
     or v_policy.with_check is null or v_policy.with_check = 'true'
     or not (v_policy.roles @> array['anon']::name[])
     or (v_policy.roles @> array['authenticated']::name[]) then
    raise exception 'keepalive_policy_not_restricted_insert_only';
  end if;
end
$$;

-- Exercise the unchanged insert contract as anon; transaction rollback preserves the table.
begin;
set local role anon;
insert into public.keepalive_pings(id,label,note,updated_at)
values (
  9223372036854770000,
  'ping ' || (to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS') || '+00:00'),
  'mis à jour ' || (to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS') || '+00:00'),
  now()
);
reset role;
rollback;
