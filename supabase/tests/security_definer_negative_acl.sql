-- Automated negative ACL & privilege tests for SECURITY DEFINER functions and private schema tables.
-- Rollback-only: safe to run inside a single transaction on staging or disposable environments.
-- Verifies runtime enforcement of SQLSTATE 42501 (insufficient_privilege) for anon and authenticated roles.

begin;

do $neg_acl$
declare
  v_caught boolean;
  v_code text;
begin
  -- 1. anon must fail closed (42501) on private tables
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;

  v_caught := false;
  begin
    perform count(*) from private.system_owners;
  exception when insufficient_privilege then
    v_caught := true;
    v_code := sqlstate;
  end;
  if not v_caught or v_code <> '42501' then
    raise exception 'expected 42501 for anon select on private.system_owners, got caught=% code=%', v_caught, v_code;
  end if;

  v_caught := false;
  begin
    perform count(*) from private.web_order_delivery_secrets;
  exception when insufficient_privilege then
    v_caught := true;
    v_code := sqlstate;
  end;
  if not v_caught or v_code <> '42501' then
    raise exception 'expected 42501 for anon select on private.web_order_delivery_secrets, got caught=% code=%', v_caught, v_code;
  end if;

  -- 2. anon must fail closed (42501) on revoked SECURITY DEFINER and privileged RPCs
  v_caught := false;
  begin
    perform public.bootstrap_organization('00000000-0000-0000-0000-000000000001', 'Evil Org', null);
  exception when insufficient_privilege then
    v_caught := true;
  end;
  if not v_caught then
    raise exception 'expected insufficient_privilege (42501) for anon calling public.bootstrap_organization';
  end if;

  v_caught := false;
  begin
    perform public.pos_is_system_owner();
  exception when insufficient_privilege then
    v_caught := true;
  end;
  if not v_caught then
    raise exception 'expected insufficient_privilege (42501) for anon calling public.pos_is_system_owner';
  end if;

  v_caught := false;
  begin
    perform public.pos_list_demo_populations(gen_random_uuid());
  exception when insufficient_privilege then
    v_caught := true;
  end;
  if not v_caught then
    raise exception 'expected insufficient_privilege (42501) for anon calling public.pos_list_demo_populations';
  end if;

  v_caught := false;
  begin
    perform private.pos_cleanup_demo_population_internal('{}'::jsonb);
  exception when insufficient_privilege then
    v_caught := true;
  end;
  if not v_caught then
    raise exception 'expected insufficient_privilege (42501) for anon calling private.pos_cleanup_demo_population_internal';
  end if;

  reset role;

  -- 3. authenticated can execute the private Populate helpers only through their
  -- explicit grants; each helper must still reject a missing Auth identity before
  -- validating payloads or touching tenant data. The public wrappers are invoker
  -- functions and require these grants. The private schema is not exposed to anon.
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role authenticated;

  if not has_function_privilege('authenticated','private.pos_populate_demo_data_internal(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','private.pos_cleanup_demo_population_internal(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','private.pos_cleanup_demo_products_internal(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','private.pos_import_demo_products_internal(jsonb)','EXECUTE') then
    raise exception 'expected authenticated EXECUTE grants required by invoker wrappers';
  end if;

  v_caught := false;
  begin
    perform private.pos_populate_demo_data_internal('{}'::jsonb);
  exception when sqlstate '28000' then v_caught := true;
  end;
  if not v_caught then raise exception 'populate helper did not reject missing Auth identity'; end if;

  v_caught := false;
  begin
    perform private.pos_cleanup_demo_population_internal('{}'::jsonb);
  exception when sqlstate '28000' then v_caught := true;
  end;
  if not v_caught then raise exception 'population cleanup helper did not reject missing Auth identity'; end if;

  v_caught := false;
  begin
    perform private.pos_cleanup_demo_products_internal('{}'::jsonb);
  exception when sqlstate '28000' then v_caught := true;
  end;
  if not v_caught then raise exception 'product cleanup helper did not reject missing Auth identity'; end if;

  v_caught := false;
  begin
    perform private.pos_import_demo_products_internal('{}'::jsonb);
  exception when sqlstate '28000' then v_caught := true;
  end;
  if not v_caught then raise exception 'product import helper did not reject missing Auth identity'; end if;

  -- Non-owner authenticated caller must be rejected with 42501 by pos_create_organization
  v_caught := false;
  begin
    perform public.pos_create_organization('Unauthorized Org');
  exception when insufficient_privilege then
    v_caught := true;
  end;
  if not v_caught then
    raise exception 'expected insufficient_privilege (42501) for non-system-owner calling public.pos_create_organization';
  end if;

  reset role;
end;
$neg_acl$;

rollback;
