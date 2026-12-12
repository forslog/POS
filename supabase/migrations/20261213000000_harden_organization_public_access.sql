-- Remove the obsolete anonymous direct-read path for organizations.
-- Public storefront discovery remains available only through the explicitly
-- scoped SECURITY DEFINER RPCs pos_list_public_storefronts / pos_get_public_storefront.

begin;

revoke all privileges on table public.organizations from public, anon;
drop policy if exists organizations_public_catalog on public.organizations;

do $$
begin
  if has_table_privilege('anon', 'public.organizations', 'SELECT') then
    raise exception 'Security regression: anon can still SELECT public.organizations';
  end if;

  if not has_table_privilege('authenticated', 'public.organizations', 'SELECT') then
    raise exception 'Regression: authenticated lost organization SELECT needed by scoped RLS';
  end if;

  if not has_function_privilege('anon', 'public.pos_list_public_storefronts()', 'EXECUTE')
     or not has_function_privilege('anon', 'public.pos_get_public_storefront(text)', 'EXECUTE') then
    raise exception 'Regression: anonymous storefront RPC access was removed';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'organizations'
      and policyname = 'organizations_public_catalog'
  ) then
    raise exception 'Security regression: obsolete organizations_public_catalog policy remains';
  end if;
end;
$$;

commit;
