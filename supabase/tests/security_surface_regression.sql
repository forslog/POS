-- Security surface regression checks for public API roles and SECURITY DEFINER RPCs.
do $$
declare
  v_signature text;
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity
  ) then
    raise exception 'public_table_without_rls_detected';
  end if;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef
      and (p.proconfig is null or not exists (
        select 1 from unnest(p.proconfig) c where c like 'search_path=%'
      ))
  ) then
    raise exception 'security_definer_missing_search_path';
  end if;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef
      and has_function_privilege('anon',p.oid,'EXECUTE')
      and p.proname not in ('pos_get_public_storefront','pos_list_public_storefronts')
  ) then
    raise exception 'unexpected_anon_security_definer_execution';
  end if;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef
      and has_function_privilege('authenticated',p.oid,'EXECUTE')
      and p.prosrc not ilike '%auth.uid%'
      and p.prosrc not ilike '%auth.jwt%'
      and p.prosrc not ilike '%private.has_org_role%'
      and p.prosrc not ilike '%private.is_system_owner%'
      and p.proname not in ('pos_get_public_storefront','pos_list_public_storefronts')
  ) then
    raise exception 'authenticated_security_definer_missing_identity_or_role_guard';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='public'
      and (qual='true' or with_check='true')
      and not (tablename='permissions' and policyname='permissions_read_authenticated'
               and cmd='SELECT' and roles @> array['authenticated']::name[])
  ) then
    raise exception 'unreviewed_permissive_true_rls_policy';
  end if;

  if has_schema_privilege('anon','public','CREATE')
     or has_schema_privilege('authenticated','public','CREATE')
     or has_schema_privilege('anon','private','CREATE')
     or has_schema_privilege('authenticated','private','CREATE') then
    raise exception 'api_role_can_create_in_application_schema';
  end if;

  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p')
      and c.relrowsecurity
      and not exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname)
      and (
        has_table_privilege('anon',c.oid,'SELECT') or has_table_privilege('anon',c.oid,'INSERT')
        or has_table_privilege('anon',c.oid,'UPDATE') or has_table_privilege('anon',c.oid,'DELETE')
        or has_table_privilege('authenticated',c.oid,'SELECT') or has_table_privilege('authenticated',c.oid,'INSERT')
        or has_table_privilege('authenticated',c.oid,'UPDATE') or has_table_privilege('authenticated',c.oid,'DELETE')
      )
  ) then
    raise exception 'rls_table_without_policy_has_direct_api_grants';
  end if;
end
$$;
