-- Rollback-only lifecycle tests for Founder-managed buyer licenses and store capacity.
begin;

do $fixtures$
declare
  v_founder uuid;
  v_owner uuid := gen_random_uuid();
begin
  select so.user_id into v_founder
  from private.system_owners so join auth.users u on u.id=so.user_id
  where u.email_confirmed_at is not null and u.deleted_at is null
  limit 1;
  if v_founder is null then raise exception 'TEST_REQUIRES_CONFIRMED_SYSTEM_FOUNDER'; end if;
  insert into auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,
    created_at,updated_at,is_sso_user,is_anonymous)
  values(v_owner,'authenticated','authenticated','license-owner-'||v_owner::text||'@example.invalid',
    now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false);
  perform set_config('pos_test.license_founder',v_founder::text,true);
  perform set_config('pos_test.license_owner',v_owner::text,true);
end;
$fixtures$;

set local role authenticated;
do $test$
declare
  v_founder uuid:=current_setting('pos_test.license_founder')::uuid;
  v_owner uuid:=current_setting('pos_test.license_owner')::uuid;
  v_result jsonb;
  v_account uuid;
  v_org uuid;
  v_store1 uuid;
  v_store2 uuid;
  v_register1 uuid;
  v_register2 uuid;
  v_count integer;
  v_blocked boolean;
begin
  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);
  v_result:=public.pos_create_customer_account('Rollback license lifecycle',v_owner,2);
  v_account:=(v_result->>'account_id')::uuid;
  perform set_config('pos_test.license_account',v_account::text,true);
  if v_account is null or (v_result->>'max_organizations')::integer<>1
     or (v_result->>'max_stores')::integer<>2 then
    raise exception 'LICENSE_TEST_ACCOUNT_CREATE_FAILED';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner::text,'role','authenticated')::text,true);
  v_result:=public.pos_create_account_organization(v_account,'License test organization');
  v_org:=(v_result->>'organization_id')::uuid;
  if v_org is null or (v_result->>'created')::boolean is not true then
    raise exception 'LICENSE_TEST_SINGLE_ORGANIZATION_CREATE_FAILED';
  end if;
  v_result:=public.pos_create_account_organization(v_account,'Attempt second organization');
  if (v_result->>'organization_id')::uuid<>v_org or (v_result->>'created')::boolean is not false then
    raise exception 'LICENSE_TEST_SECOND_ORGANIZATION_NOT_IDEMPOTENT';
  end if;

  v_result:=public.pos_create_account_store(v_account,'License store one');
  v_store1:=(v_result->>'store_id')::uuid;
  v_result:=public.pos_create_account_store(v_account,'License store two');
  v_store2:=(v_result->>'store_id')::uuid;
  if v_store1 is null or v_store2 is null then raise exception 'LICENSE_TEST_STORE_CREATE_FAILED'; end if;

  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);
  perform public.pos_manage_customer_account_license_v2(
    v_account,2,1,2,1,'active',now()-interval '1 day',now()+interval '30 days','active');

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner::text,'role','authenticated')::text,true);
  v_register1:=(public.pos_create_store_register(v_org,v_store1,'License register one')->>'register_id')::uuid;
  v_register2:=(public.pos_create_store_register(v_org,v_store2,'License register two')->>'register_id')::uuid;
  if v_register1 is null or v_register2 is null then raise exception 'LICENSE_TEST_REGISTER_CREATE_FAILED'; end if;

  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);
  select count(*) into v_count from public.pos_list_customer_accounts_for_founder_v2()
  where account_id=v_account and max_stores=2 and max_registers=2 and store_count=2;
  if v_count<>1 then raise exception 'FOUNDER_ACCOUNT_STORE_DIRECTORY_INCOMPLETE'; end if;
  v_blocked:=false;
  begin
    perform public.pos_manage_customer_account_license_v2(
      v_account,2,1,1,1,'active',now()-interval '1 day',now()+interval '30 days','active');
  exception when check_violation then v_blocked:=true;
  end;
  if not v_blocked then raise exception 'LICENSE_REGISTER_QUOTA_REDUCED_BELOW_CURRENT_USAGE'; end if;

  v_result:=public.pos_manage_customer_account_license_v2(
    v_account,2,1,1,1,'suspended',now()-interval '1 day',now()+interval '30 days','active');
  if v_result->>'license_status'<>'suspended' then raise exception 'LICENSE_SUSPENSION_FAILED'; end if;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner::text,'role','authenticated')::text,true);
  v_blocked:=false;
  begin
    perform public.pos_create_account_store(v_account,'Blocked while license suspended');
  exception when insufficient_privilege then v_blocked:=true;
  end;
  if not v_blocked then raise exception 'SUSPENDED_LICENSE_ALLOWED_STORE_CREATION'; end if;

  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);
  v_blocked:=false;
  begin
    perform public.pos_manage_customer_account_license_v2(
      v_account,1,1,1,1,'active',now()-interval '1 day',now()+interval '30 days','active');
  exception when check_violation then v_blocked:=true;
  end;
  if not v_blocked then raise exception 'LICENSE_STORE_QUOTA_REDUCED_BELOW_CURRENT_USAGE'; end if;

  v_result:=public.pos_manage_customer_account_license_v2(
    v_account,2,1,1,1,'active',now()-interval '1 day',now()+interval '365 days','suspended');
  if v_result->>'account_status'<>'suspended' then raise exception 'ACCOUNT_SUSPENSION_FAILED'; end if;
  if private.has_customer_account_role(v_account,array['account_owner']::text[]) then
    raise exception 'SUSPENDED_ACCOUNT_RETAINED_OWNER_ACCESS';
  end if;

  v_result:=public.pos_manage_customer_account_license_v2(
    v_account,2,1,1,1,'active',now()-interval '1 day',null,'active');
  if v_result->>'account_status'<>'active' or v_result->>'license_status'<>'active' then
    raise exception 'ACCOUNT_REACTIVATION_FAILED';
  end if;
end;
$test$;
reset role;

do $audit$
declare
  v_account uuid:=current_setting('pos_test.license_account')::uuid;
  v_founder uuid:=current_setting('pos_test.license_founder')::uuid;
  v_count integer;
begin
  select count(*) into v_count from private.customer_account_audit_events
  where account_id=v_account and actor_uid=v_founder and action='customer_account.license_updated';
  if v_count<>4 then raise exception 'LICENSE_AUDIT_EVENTS_MISSING:%',v_count; end if;
end;
$audit$;

rollback;
