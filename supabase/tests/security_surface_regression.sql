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
    select 1 from pg_policies
    where schemaname='public'
      and roles @> array['anon']::name[]
      and not (tablename='keepalive_pings' and policyname='keepalive_anon_insert'
               and cmd='INSERT' and not (roles @> array['authenticated']::name[]))
  ) then
    raise exception 'unexpected_anon_public_table_policy';
  end if;


  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef
      and has_function_privilege('authenticated',p.oid,'EXECUTE')
      and p.prosrc not ilike '%auth.uid%'
      and p.prosrc not ilike '%auth.jwt%'
      and p.prosrc not ilike '%private.has_org_role%'
      and p.prosrc not ilike '%private.has_customer_account_role%'
      and p.prosrc not ilike '%private.has_customer_account_organization_role%'
      and p.prosrc not ilike '%private.is_system_owner%'
      and p.proname not in ('pos_get_public_storefront','pos_list_public_storefronts')
  ) then
    raise exception 'authenticated_security_definer_missing_identity_or_role_guard';
  end if;

  if position('auth.uid()' in pg_get_functiondef('private.has_customer_account_role(uuid,text[])'::regprocedure)) = 0
     or position('auth.uid()' in pg_get_functiondef('private.has_customer_account_organization_role(uuid,uuid,text[])'::regprocedure)) = 0 then
    raise exception 'customer_account_authorization_helper_missing_auth_uid_guard';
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

  -- No direct anon table access is permitted. The one intentional exception is
  -- INSERT-only keepalive, protected by its narrow timestamp policy.
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p')
      and (
        has_table_privilege('anon',c.oid,'SELECT')
        or has_table_privilege('anon',c.oid,'UPDATE')
        or has_table_privilege('anon',c.oid,'DELETE')
        or has_table_privilege('anon',c.oid,'TRUNCATE')
        or has_table_privilege('anon',c.oid,'TRIGGER')
        or has_table_privilege('anon',c.oid,'REFERENCES')
        or has_table_privilege('anon',c.oid,'MAINTAIN')
        or (c.relname <> 'keepalive_pings' and has_table_privilege('anon',c.oid,'INSERT'))
      )
  ) then
    raise exception 'unexpected_anon_direct_public_table_privilege';
  end if;

  -- Authenticated clients are read-only on public tables; all writes go through
  -- tenant-checked transactional RPCs.
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p')
      and (
        has_table_privilege('authenticated',c.oid,'INSERT')
        or has_table_privilege('authenticated',c.oid,'UPDATE')
        or has_table_privilege('authenticated',c.oid,'DELETE')
        or has_table_privilege('authenticated',c.oid,'TRUNCATE')
        or has_table_privilege('authenticated',c.oid,'TRIGGER')
        or has_table_privilege('authenticated',c.oid,'REFERENCES')
        or has_table_privilege('authenticated',c.oid,'MAINTAIN')
      )
  ) then
    raise exception 'authenticated_direct_public_table_mutation_privilege_detected';
  end if;

  if exists (
    select 1
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    join pg_roles r on r.oid=a.grantee
    where d.defaclrole='postgres'::regrole
      and d.defaclnamespace='public'::regnamespace
      and (
        (d.defaclobjtype='r' and r.rolname='anon')
        or (d.defaclobjtype='r' and r.rolname='authenticated'
            and a.privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'))
        or (d.defaclobjtype='f' and r.rolname in ('anon','authenticated') and a.privilege_type='EXECUTE')
        or (d.defaclobjtype='S' and r.rolname in ('anon','authenticated'))
      )
  ) then
    raise exception 'unsafe_postgres_public_default_privileges';
  end if;
end
$$;
