-- Customer-account role hierarchy and organization-scope regression test.
-- Run with a privileged SQL runner against a disposable Supabase database.
-- All Auth fixtures and application rows are rolled back.
begin;

do $fixtures$
declare
  v_owner_a uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_global_admin uuid := gen_random_uuid();
  v_org_admin_a uuid := gen_random_uuid();
  v_org_admin_b uuid := gen_random_uuid();
  v_replacement_admin uuid := gen_random_uuid();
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
    (v_global_admin,'authenticated','authenticated','global-admin-'||v_global_admin::text||'@example.invalid',now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false),
    (v_org_admin_a,'authenticated','authenticated','org-admin-a-'||v_org_admin_a::text||'@example.invalid',now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false),
    (v_org_admin_b,'authenticated','authenticated','org-admin-b-'||v_org_admin_b::text||'@example.invalid',now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false),
    (v_replacement_admin,'authenticated','authenticated','replacement-admin-'||v_replacement_admin::text||'@example.invalid',now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false);

  perform set_config('pos_test.founder',v_founder::text,true);
  perform set_config('pos_test.owner_a',v_owner_a::text,true);
  perform set_config('pos_test.owner_b',v_owner_b::text,true);
  perform set_config('pos_test.global_admin',v_global_admin::text,true);
  perform set_config('pos_test.org_admin_a',v_org_admin_a::text,true);
  perform set_config('pos_test.org_admin_b',v_org_admin_b::text,true);
  perform set_config('pos_test.replacement_admin',v_replacement_admin::text,true);
end;
$fixtures$;

set local role authenticated;

do $test$
declare
  v_founder uuid := current_setting('pos_test.founder')::uuid;
  v_owner_a uuid := current_setting('pos_test.owner_a')::uuid;
  v_owner_b uuid := current_setting('pos_test.owner_b')::uuid;
  v_global_admin uuid := current_setting('pos_test.global_admin')::uuid;
  v_org_admin_a uuid := current_setting('pos_test.org_admin_a')::uuid;
  v_org_admin_b uuid := current_setting('pos_test.org_admin_b')::uuid;
  v_replacement_admin uuid := current_setting('pos_test.replacement_admin')::uuid;
  v_account_a uuid;
  v_account_b uuid;
  v_org_a1 uuid;
  v_org_a2 uuid;
  v_org_b1 uuid;
  v_org_b2 uuid;
  v_result jsonb;
  v_count integer;
  v_blocked boolean;
begin
  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);

  v_result := public.pos_create_customer_account('Role test single admin',v_owner_a,3);
  v_account_a := (v_result->>'account_id')::uuid;
  v_result := public.pos_create_customer_account('Role test per organization',v_owner_b,3);
  v_account_b := (v_result->>'account_id')::uuid;

  -- Founder provisions Account Owners, never account_admins.
  select count(*) into v_count from public.customer_account_members
  where account_id=v_account_a and user_id=v_owner_a and role='account_owner' and status='active';
  if v_count<>1 then raise exception 'FOUNDER_DID_NOT_PROVISION_ACCOUNT_OWNER'; end if;

  -- Single-admin mode: owner assigns one global admin; that admin is provisioned in all organizations.
  perform set_config('request.jwt.claim.sub',v_owner_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_a::text,'role','authenticated')::text,true);
  perform public.pos_add_customer_account_admin_by_email(v_account_a,'global-admin-'||v_global_admin::text||'@example.invalid');
  v_result := public.pos_create_account_organization(v_account_a,'Single admin organization one');
  v_org_a1 := (v_result->>'organization_id')::uuid;
  v_result := public.pos_create_account_organization(v_account_a,'Single admin organization two');
  v_org_a2 := (v_result->>'organization_id')::uuid;

  -- Reassigning the single global admin revokes the previous admin across every org.
  perform set_config('request.jwt.claim.sub',v_owner_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_a::text,'role','authenticated')::text,true);
  perform public.pos_add_customer_account_admin_by_email(
    v_account_a,'replacement-admin-'||v_replacement_admin::text||'@example.invalid'
  );
  select count(*) into v_count from public.customer_account_members
  where account_id=v_account_a and role='account_admin' and organization_id is null and status='active';
  if v_count<>1 then raise exception 'SINGLE_ADMIN_MODE_ALLOWED_MULTIPLE_GLOBAL_ADMINS'; end if;
  select count(*) into v_count from public.organization_members
  where organization_id in (v_org_a1,v_org_a2) and firebase_uid=v_global_admin::text
    and status='revoked' and not is_active;
  if v_count<>2 then raise exception 'REPLACED_GLOBAL_ADMIN_NOT_REVOKED_IN_ALL_ORGS'; end if;

  perform set_config('request.jwt.claim.sub',v_replacement_admin::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_replacement_admin::text,'role','authenticated')::text,true);
  select count(*) into v_count from public.organizations where id in (v_org_a1,v_org_a2);
  if v_count<>2 then raise exception 'GLOBAL_ACCOUNT_ADMIN_CANNOT_ACCESS_ALL_ACCOUNT_ORGS'; end if;

  -- Per-organization mode: owner creates orgs and assigns distinct admins.
  perform set_config('request.jwt.claim.sub',v_owner_b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_b::text,'role','authenticated')::text,true);
  perform public.pos_set_customer_account_admin_mode(v_account_b,'per_organization');
  v_result := public.pos_create_account_organization(v_account_b,'Scoped organization one');
  v_org_b1 := (v_result->>'organization_id')::uuid;
  v_result := public.pos_create_account_organization(v_account_b,'Scoped organization two');
  v_org_b2 := (v_result->>'organization_id')::uuid;
  perform public.pos_assign_customer_account_admin_to_organization(v_account_b,v_org_b1,'org-admin-a-'||v_org_admin_a::text||'@example.invalid');
  perform public.pos_assign_customer_account_admin_to_organization(v_account_b,v_org_b2,'org-admin-b-'||v_org_admin_b::text||'@example.invalid');
  select count(*) into v_count from public.pos_list_customer_account_admins(v_account_b)
  where status='active';
  if v_count<>2 then raise exception 'ACCOUNT_OWNER_ADMIN_LIST_INCOMPLETE'; end if;

  perform set_config('request.jwt.claim.sub',v_org_admin_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_org_admin_a::text,'role','authenticated')::text,true);
  select count(*) into v_count from public.organizations where customer_account_id=v_account_b;
  if v_count<>1 then raise exception 'SCOPED_ADMIN_CAN_SEE_OTHER_ORGANIZATIONS'; end if;
  if private.has_customer_account_role(v_account_b,array['account_admin']::text[]) then
    raise exception 'SCOPED_ADMIN_ESCALATED_TO_ACCOUNT_WIDE_ADMIN';
  end if;
  if not private.has_customer_account_organization_role(v_account_b,v_org_b1,array['account_admin']::text[]) then
    raise exception 'SCOPED_ADMIN_CANNOT_ACCESS_ASSIGNED_ORGANIZATION';
  end if;
  if private.has_customer_account_organization_role(v_account_b,v_org_b2,array['account_admin']::text[]) then
    raise exception 'SCOPED_ADMIN_CAN_ACCESS_UNASSIGNED_ORGANIZATION';
  end if;

  v_blocked := false;
  begin
    perform public.pos_create_account_organization(v_account_b,'Forbidden organization by scoped admin');
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'SCOPED_ADMIN_CREATED_NEW_ORGANIZATION'; end if;

  -- Replacing an assigned admin revokes the former admin's local access.
  perform set_config('request.jwt.claim.sub',v_owner_b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_b::text,'role','authenticated')::text,true);
  perform public.pos_assign_customer_account_admin_to_organization(
    v_account_b,v_org_b1,'replacement-admin-'||v_replacement_admin::text||'@example.invalid'
  );
  select count(*) into v_count from public.organization_members
  where organization_id=v_org_b1 and firebase_uid=v_org_admin_a::text
    and status='revoked' and not is_active;
  if v_count<>1 then raise exception 'REPLACED_ADMIN_LOCAL_MEMBERSHIP_NOT_REVOKED'; end if;

  perform set_config('request.jwt.claim.sub',v_org_admin_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_org_admin_a::text,'role','authenticated')::text,true);
  select count(*) into v_count from public.organizations where id=v_org_b1;
  if v_count<>0 then raise exception 'REPLACED_ADMIN_RETAINED_ORGANIZATION_ACCESS'; end if;

  -- Owner can revoke the remaining scoped admin, then safely change the account mode.
  perform set_config('request.jwt.claim.sub',v_owner_b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_b::text,'role','authenticated')::text,true);
  perform public.pos_revoke_customer_account_admin(v_account_b,v_org_b1);
  perform public.pos_revoke_customer_account_admin(v_account_b,v_org_b2);
  perform public.pos_set_customer_account_admin_mode(v_account_b,'single_admin');
  select count(*) into v_count from public.customer_account_members
  where account_id=v_account_b and role='account_admin' and status='active';
  if v_count<>0 then raise exception 'REVOKED_SCOPED_ADMINS_REMAIN_ACTIVE'; end if;

  -- Account Owner can see its own account but not the other tenant.
  perform set_config('request.jwt.claim.sub',v_owner_a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner_a::text,'role','authenticated')::text,true);
  select count(*) into v_count from public.customer_accounts where id=v_account_a;
  if v_count<>1 then raise exception 'ACCOUNT_OWNER_CANNOT_READ_OWN_ACCOUNT'; end if;
  select count(*) into v_count from public.customer_accounts where id=v_account_b;
  if v_count<>0 then raise exception 'ACCOUNT_OWNER_CROSSED_TENANT_BOUNDARY'; end if;

  -- Revoking a global admin removes access everywhere and allows switching modes.
  perform public.pos_revoke_customer_account_admin(v_account_a,null);
  perform public.pos_set_customer_account_admin_mode(v_account_a,'per_organization');
  select count(*) into v_count from public.customer_account_members
  where account_id=v_account_a and role='account_admin' and status='active';
  if v_count<>0 then raise exception 'REVOKED_GLOBAL_ADMIN_REMAINS_ACTIVE'; end if;
end;
$test$;

rollback;
