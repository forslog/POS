-- Integration contract for migrations 0001-0003. Runs against disposable PostgreSQL only.
begin;

-- Supabase grants service_role broad table access and BYPASSRLS. Reproduce that
-- execution context locally so SECURITY INVOKER RPCs are tested as production calls.
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
set local role service_role;

do $$
declare
  v_org uuid;
  v_demo uuid;
  v_demo_again uuid;
  v_created boolean;
  v_count integer;
begin
  if has_function_privilege('anon', 'public.bootstrap_organization(text,text,text)', 'EXECUTE') then
    raise exception 'anon must not execute bootstrap_organization';
  end if;
  if has_function_privilege('authenticated', 'public.activate_demo_organization(text,text)', 'EXECUTE') then
    raise exception 'authenticated must not execute activate_demo_organization';
  end if;
  if not has_function_privilege('service_role', 'public.bootstrap_organization(text,text,text)', 'EXECUTE') then
    raise exception 'service_role must execute bootstrap_organization';
  end if;
  if not has_function_privilege('service_role', 'public.activate_demo_organization(text,text)', 'EXECUTE') then
    raise exception 'service_role must execute activate_demo_organization';
  end if;

  select organization_id into v_org
  from public.bootstrap_organization('ci-firebase-user-001', 'CI Organization', 'CI Owner');
  if v_org is null then raise exception 'bootstrap did not return organization'; end if;

  begin
    perform public.bootstrap_organization('ci-firebase-user-001', 'Second Organization', 'CI Owner');
    raise exception 'second bootstrap unexpectedly succeeded';
  exception when unique_violation then
    null;
  end;

  select organization_id, created into v_demo, v_created
  from public.activate_demo_organization('ci-firebase-user-001', 'CI Demo');
  if v_demo is null or v_created is not true then
    raise exception 'first demo activation must create a tenant';
  end if;

  select organization_id, created into v_demo_again, v_created
  from public.activate_demo_organization('ci-firebase-user-001', 'CI Demo');
  if v_demo_again <> v_demo or v_created is not false then
    raise exception 'demo activation is not idempotent';
  end if;

  if not exists (
    select 1 from public.organizations
    where id = v_demo and is_demo = true and demo_owner_uid = 'ci-firebase-user-001'
  ) then raise exception 'demo tenant ownership marker missing'; end if;

  select count(*) into v_count from public.products where organization_id = v_demo;
  if v_count <> 3 then raise exception 'expected exactly 3 demo products, got %', v_count; end if;

  select count(*) into v_count from public.stock_movements where organization_id = v_demo;
  if v_count <> 3 then raise exception 'expected exactly 3 demo stock movements, got %', v_count; end if;

  if exists (
    select 1 from public.products p
    where p.organization_id = v_org and p.sku like 'DEMO-%'
  ) then raise exception 'demo seed leaked into production organization'; end if;
end;
$$;

rollback;
