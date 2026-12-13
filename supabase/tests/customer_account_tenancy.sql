-- Buyer account tenancy regression test.
-- Run with a privileged SQL runner against a disposable Supabase database.
-- All Auth fixtures, account rows, memberships, organizations and ledger rows are rolled back.
begin;

do $fixtures$
declare
  v_founder uuid;
  v_founder_email text;
  v_admin_a uuid := gen_random_uuid();
  v_admin_b uuid := gen_random_uuid();
  v_admin_c uuid := gen_random_uuid();
begin
  select so.user_id,u.email into v_founder,v_founder_email
  from private.system_owners so join auth.users u on u.id=so.user_id limit 1;
  if v_founder is null then raise exception 'TEST_REQUIRES_SYSTEM_FOUNDER'; end if;

  insert into auth.users(
    id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,
    created_at,updated_at,is_sso_user,is_anonymous
  ) values
    (v_admin_a,'authenticated','authenticated','account-a-'||v_admin_a::text||'@example.invalid',now(),
     '{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false),
    (v_admin_b,'authenticated','authenticated','account-b-'||v_admin_b::text||'@example.invalid',now(),
     '{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false),
    (v_admin_c,'authenticated','authenticated','account-c-'||v_admin_c::text||'@example.invalid',now(),
     '{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false);

  perform set_config('pos_test.founder',v_founder::text,true);
  perform set_config('pos_test.founder_email',v_founder_email,true);
  perform set_config('pos_test.admin_a',v_admin_a::text,true);
  perform set_config('pos_test.admin_b',v_admin_b::text,true);
  perform set_config('pos_test.admin_c',v_admin_c::text,true);
end;
$fixtures$;

set local role authenticated;

do $test$
declare
  v_founder uuid := current_setting('pos_test.founder')::uuid;
  v_admin_a uuid := current_setting('pos_test.admin_a')::uuid;
  v_admin_b uuid := current_setting('pos_test.admin_b')::uuid;
  v_admin_c uuid := current_setting('pos_test.admin_c')::uuid;
  v_account uuid;
  v_account_b uuid;
  v_org uuid;
  v_result jsonb;
  v_count integer;
  v_blocked boolean;
begin
  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);

  v_result := public.pos_create_customer_account('Rollback buyer account',v_admin_a,1);
  v_account := (v_result->>'account_id')::uuid;
  if v_account is null then raise exception 'FOUNDER_ACCOUNT_PROVISIONING_FAILED'; end if;

  -- Provision a second independent customer account for negative cross-tenant checks.
  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);
  v_result := public.pos_create_customer_account('Rollback isolated buyer account',v_admin_c,1);
  v_account_b := (v_result->>'account_id')::uuid;

  -- A non-Founder cannot create another buyer account or operate another account.
  perform set_config('request.jwt.claim.sub',v_admin_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin_a::text,'role','authenticated')::text,true);
  select count(*) into v_count from public.customer_accounts where id=v_account_b;
  if v_count<>0 then raise exception 'CROSS_ACCOUNT_CUSTOMER_ACCOUNT_VISIBLE'; end if;
  v_blocked := false;
  begin
    perform public.pos_create_account_organization(v_account_b,'Cross tenant forbidden organization');
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'ACCOUNT_ADMIN_CREATED_ORGANIZATION_IN_FOREIGN_ACCOUNT'; end if;

  -- A non-Founder cannot create another buyer account.
  perform set_config('request.jwt.claim.sub',v_admin_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin_a::text,'role','authenticated')::text,true);
  v_blocked := false;
  begin
    perform public.pos_create_customer_account('Forbidden account',v_admin_b,1);
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'NON_FOUNDER_CREATED_BUYER_ACCOUNT'; end if;

  -- First account admin adds a second administrator.
  v_result := public.pos_add_customer_account_admin_by_email(
    v_account,'account-b-'||v_admin_b::text||'@example.invalid'
  );
  if coalesce((v_result->>'ok')::boolean,false) is not true then
    raise exception 'SECOND_ACCOUNT_ADMIN_PROVISIONING_FAILED';
  end if;

  perform set_config('request.jwt.claim.sub',v_admin_b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin_b::text,'role','authenticated')::text,true);

  select count(*) into v_count
  from public.pos_list_my_customer_account_admins()
  where account_id=v_account;
  if v_count<>2 then raise exception 'ACCOUNT_ADMIN_DIRECTORY_INCOMPLETE'; end if;

  v_result := public.pos_create_account_organization(v_account,'Rollback buyer organization');
  v_org := (v_result->>'organization_id')::uuid;
  if v_org is null then raise exception 'SECOND_ACCOUNT_ADMIN_ORGANIZATION_CREATION_FAILED'; end if;
  perform set_config('pos_test.account_id',v_account::text,true);
  perform set_config('pos_test.organization_id',v_org::text,true);

  select count(*) into v_count from public.organization_members
  where organization_id=v_org and firebase_uid=v_admin_b::text and role='admin' and is_active;
  if v_count<>1 then raise exception 'ACCOUNT_ADMIN_LOCAL_ADMIN_MEMBERSHIP_MISSING'; end if;

  select count(*) into v_count from public.organization_members
  where organization_id=v_org and firebase_uid=v_admin_a::text and role='admin' and is_active;
  if v_count<>1 then raise exception 'ALL_ACCOUNT_ADMINS_NOT_PROVISIONED_IN_NEW_ORG'; end if;

  select count(*) into v_count from public.organizations where id=v_org and customer_account_id=v_account;
  if v_count<>1 then raise exception 'ACCOUNT_ORGANIZATION_RLS_VISIBILITY_FAILED'; end if;

  -- Quota of one organization must reject a second active organization.
  v_blocked := false;
  begin
    perform public.pos_create_account_organization(v_account,'Quota overflow organization');
  exception when check_violation then v_blocked := true;
  end;
  if not v_blocked then raise exception 'ACCOUNT_ORGANIZATION_QUOTA_NOT_ENFORCED'; end if;

  -- Account admin cannot become organization Owner or reassign the organization to another tenant.
  v_blocked := false;
  begin
    update public.organization_members set role='owner'
    where organization_id=v_org and firebase_uid=v_admin_b::text;
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'ACCOUNT_ADMIN_PROMOTED_TO_ORGANIZATION_OWNER'; end if;

  v_blocked := false;
  begin
    update public.organizations set customer_account_id=null where id=v_org;
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'ACCOUNT_ADMIN_REASSIGNED_ORGANIZATION'; end if;

  raise notice 'PASS: Founder provisioning, multiple account admins, account-admin organization creation, local admin membership, tenant visibility, quota, owner boundary and tenant reassignment guard.';
end;
$test$;

reset role;
-- Create the Founder Owner membership as the privileged test runner, while
-- preserving the Founder JWT context for the database trigger.
select set_config('request.jwt.claim.sub',current_setting('pos_test.founder'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('pos_test.founder'),'role','authenticated')::text,true);
select set_config('pos_test.founder_email',(select email from auth.users where id=current_setting('pos_test.founder')::uuid),true);
insert into public.organization_members(
  organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
)
select current_setting('pos_test.organization_id')::uuid,u.id::text,u.email,
       coalesce(u.raw_user_meta_data->>'full_name',u.email),'owner','active',now(),true
from auth.users u
where u.id=current_setting('pos_test.founder')::uuid;

set local role authenticated;
do $owner_protection$
declare
  v_founder uuid := current_setting('pos_test.founder')::uuid;
  v_admin uuid := current_setting('pos_test.admin_b')::uuid;
  v_account uuid := current_setting('pos_test.account_id')::uuid;
  v_org uuid := current_setting('pos_test.organization_id')::uuid;
  v_count integer;
begin
  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin::text,'role','authenticated')::text,true);
  perform public.pos_add_customer_account_admin_by_email(
    v_account,current_setting('pos_test.founder_email')
  );
  select count(*) into v_count from public.organization_members
  where organization_id=v_org and firebase_uid=v_founder::text and role='owner' and is_active;
  if v_count<>1 then raise exception 'ACCOUNT_ADMIN_DEMOTED_FOUNDER_OWNER'; end if;
end;
$owner_protection$;

reset role;
-- Simulate Founder archival as a privileged fixture operation.
update public.organizations
set status='archived', deleted_at=now()
where id=current_setting('pos_test.organization_id')::uuid;
set local role authenticated;

do $archived_quota$
declare
  v_account uuid := current_setting('pos_test.account_id')::uuid;
  v_admin uuid := current_setting('pos_test.admin_b')::uuid;
  v_blocked boolean := false;
begin
  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin::text,'role','authenticated')::text,true);
  begin
    perform public.pos_create_account_organization(v_account,'Archived quota overflow');
  exception when check_violation then v_blocked := true;
  end;
  if not v_blocked then raise exception 'ARCHIVED_ORGANIZATION_DID_NOT_CONSUME_QUOTA'; end if;
end;
$archived_quota$;

rollback;
