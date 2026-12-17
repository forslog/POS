-- One organization per buyer, multiple stores and registers, Owner membership and tenant isolation.
-- Run with a privileged SQL runner against a disposable Supabase database.
-- All Auth fixtures and application rows are rolled back.
begin;

do $fixtures$
declare
  v_owner_a uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_admin_a uuid := gen_random_uuid();
  v_founder uuid;
begin
  select so.user_id into v_founder from private.system_owners so limit 1;
  if v_founder is null then raise exception 'TEST_REQUIRES_SYSTEM_FOUNDER'; end if;

  insert into auth.users(
    id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,
    created_at,updated_at,is_sso_user,is_anonymous
  ) values
    (v_owner_a,'authenticated','authenticated','owner-a-'||v_owner_a::text||'@example.invalid',now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false),
    (v_owner_b,'authenticated','authenticated','owner-b-'||v_owner_b::text||'@example.invalid',now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false),
    (v_admin_a,'authenticated','authenticated','admin-a-'||v_admin_a::text||'@example.invalid',now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false);

  perform set_config('pos_test.founder',v_founder::text,true);
  perform set_config('pos_test.owner_a',v_owner_a::text,true);
  perform set_config('pos_test.owner_b',v_owner_b::text,true);
  perform set_config('pos_test.admin_a',v_admin_a::text,true);
end;
$fixtures$;

set local role authenticated;

do $test$
declare
  v_founder uuid := current_setting('pos_test.founder')::uuid;
  v_owner_a uuid := current_setting('pos_test.owner_a')::uuid;
  v_owner_b uuid := current_setting('pos_test.owner_b')::uuid;
  v_admin_a uuid := current_setting('pos_test.admin_a')::uuid;
  v_account_a uuid;
  v_account_b uuid;
  v_org_a uuid;
  v_org_b uuid;
  v_store_a1 uuid;
  v_store_a2 uuid;
  v_register_a uuid;
  v_result jsonb;
  v_count integer;
  v_store_limit integer;
  v_blocked boolean := false;
begin
  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);

  -- The legacy third argument now means store capacity; organization capacity is always one.
  v_result := public.pos_create_customer_account('Buyer A',v_owner_a,2);
  v_account_a := (v_result->>'account_id')::uuid;
  v_result := public.pos_create_customer_account('Buyer B',v_owner_b,1);
  v_account_b := (v_result->>'account_id')::uuid;

  select count(*) into v_count from public.customer_account_members
  where account_id=v_account_a and user_id=v_owner_a and role='account_owner' and status='active';
  if v_count<>1 then raise exception 'FOUNDER_DID_NOT_PROVISION_ACCOUNT_OWNER'; end if;
  select max_organizations,max_stores into v_count,v_store_limit
  from public.customer_account_licenses where account_id=v_account_a;
  if v_count<>1 or v_store_limit<>2 then raise exception 'BUYER_LICENSE_QUOTAS_NOT_ALIGNED'; end if;

  -- Owner bootstraps exactly one organization and receives its protected organization Owner membership.
  perform set_config('request.jwt.claim.sub',v_owner_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_a::text,'role','authenticated')::text,true);
  v_result := public.pos_create_account_organization(v_account_a,'Buyer A organization');
  v_org_a := (v_result->>'organization_id')::uuid;
  if coalesce((v_result->>'created')::boolean,false) is not true then
    raise exception 'FIRST_ORGANIZATION_WAS_NOT_CREATED';
  end if;
  v_result := public.pos_create_account_organization(v_account_a,'Attempted second organization');
  if (v_result->>'organization_id')::uuid <> v_org_a or coalesce((v_result->>'created')::boolean,true) then
    raise exception 'SECOND_ORGANIZATION_WAS_NOT_IDEMPOTENT';
  end if;
  select count(*) into v_count from public.organizations where customer_account_id=v_account_a;
  if v_count<>1 then raise exception 'BUYER_HAS_MORE_THAN_ONE_ORGANIZATION'; end if;
  select count(*) into v_count from public.organization_members
  where organization_id=v_org_a and firebase_uid=v_owner_a::text and role='owner' and status='active' and is_active;
  if v_count<>1 then raise exception 'ACCOUNT_OWNER_NOT_PROVISIONED_AS_ORGANIZATION_OWNER'; end if;

  -- Owner can create stores, limited by max_stores, all under the same organization.
  v_result := public.pos_create_account_store(v_account_a,'Buyer A Store One');
  v_store_a1 := (v_result->>'store_id')::uuid;
  v_result := public.pos_create_account_store(v_account_a,'Buyer A Store Two');
  v_store_a2 := (v_result->>'store_id')::uuid;
  v_blocked := false;
  begin
    perform public.pos_create_account_store(v_account_a,'Buyer A Store Three');
  exception when check_violation then v_blocked := true;
  end;
  if not v_blocked then raise exception 'STORE_QUOTA_NOT_ENFORCED'; end if;
  select count(*) into v_count from public.stores
  where organization_id=v_org_a and status='active' and deleted_at is null;
  if v_count<>2 then raise exception 'EXPECTED_TWO_STORES_IN_SINGLE_ORGANIZATION'; end if;

  -- The Owner can create POS registers, limited by max_registers.
  v_result := public.pos_create_store_register(v_org_a,v_store_a1,'Main Register');
  v_register_a := (v_result->>'register_id')::uuid;
  v_blocked := false;
  begin
    perform public.pos_create_store_register(v_org_a,v_store_a2,'Second Register');
  exception when check_violation then v_blocked := true;
  end;
  if not v_blocked then raise exception 'REGISTER_QUOTA_NOT_ENFORCED'; end if;
  select count(*) into v_count from public.registers where organization_id=v_org_a and status='active';
  if v_count<>1 then raise exception 'EXPECTED_ONE_REGISTER'; end if;

  -- Owner delegates an Admin. The Admin is mapped into the single organization, not another tenant.
  perform public.pos_add_customer_account_admin_by_email(
    v_account_a,'admin-a-'||v_admin_a::text||'@example.invalid'
  );
  select count(*) into v_count from public.organization_members
  where organization_id=v_org_a and firebase_uid=v_admin_a::text and role='admin' and status='active' and is_active;
  if v_count<>1 then raise exception 'ACCOUNT_ADMIN_NOT_PROVISIONED_IN_SINGLE_ORGANIZATION'; end if;

  -- The Admin cannot create stores or a second organization.
  perform set_config('request.jwt.claim.sub',v_admin_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin_a::text,'role','authenticated')::text,true);
  v_blocked := false;
  begin
    perform public.pos_create_account_store(v_account_a,'Admin must not create store');
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'ACCOUNT_ADMIN_CREATED_OWNER_ONLY_STORE'; end if;
  v_blocked := false;
  begin
    perform public.pos_create_account_organization(v_account_a,'Attempted admin organization');
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'ADMIN_CREATED_SECOND_ORGANIZATION'; end if;

  -- A second buyer has its own single organization and no cross-tenant access.
  perform set_config('request.jwt.claim.sub',v_owner_b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_b::text,'role','authenticated')::text,true);
  v_result := public.pos_create_account_organization(v_account_b,'Buyer B organization');
  v_org_b := (v_result->>'organization_id')::uuid;
  select count(*) into v_count from public.organizations where customer_account_id=v_account_b;
  if v_count<>1 then raise exception 'BUYER_B_ORGANIZATION_COUNT_INVALID'; end if;
  select count(*) into v_count from public.customer_accounts where id=v_account_a;
  if v_count<>0 then raise exception 'BUYER_B_CROSSED_ACCOUNT_BOUNDARY'; end if;
  select count(*) into v_count from public.organizations where id=v_org_a;
  if v_count<>0 then raise exception 'BUYER_B_CROSSED_ORGANIZATION_BOUNDARY'; end if;

  -- The Founder still sees the accounts and the single-org license shape.
  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);
  select count(*) into v_count from public.pos_list_customer_accounts_for_founder_v2()
  where account_id in (v_account_a,v_account_b) and max_stores>=1;
  if v_count<>2 then raise exception 'FOUNDER_ACCOUNT_LICENSE_LIST_INCOMPLETE'; end if;
end;
$test$;

rollback;
