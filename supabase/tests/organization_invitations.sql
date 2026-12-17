-- Rollback-only coverage for invitations inside the buyer's single organization.
begin;

do $fixtures$
declare
  v_owner uuid:=gen_random_uuid();
  v_founder uuid;
begin
  select so.user_id into v_founder from private.system_owners so limit 1;
  if v_founder is null then raise exception 'TEST_REQUIRES_SYSTEM_FOUNDER'; end if;
  insert into auth.users(
    id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,
    created_at,updated_at,is_sso_user,is_anonymous
  ) values (
    v_owner,'authenticated','authenticated','invitation-owner-'||v_owner::text||'@example.invalid',
    now(),'{"provider":"google","providers":["google"]}'::jsonb,'{}'::jsonb,now(),now(),false,false
  );
  perform set_config('pos_test.invitation_owner',v_owner::text,true);
  perform set_config('pos_test.invitation_founder',v_founder::text,true);
end;
$fixtures$;

set local role authenticated;
do $test$
declare
  v_org uuid;
  v_actor_uid text;
  v_actor_email text;
  v_store_id uuid;
  v_owner uuid:=current_setting('pos_test.invitation_owner')::uuid;
  v_founder uuid:=current_setting('pos_test.invitation_founder')::uuid;
  v_account uuid;
  v_invitee_uid uuid:=gen_random_uuid();
  v_other_uid uuid:=gen_random_uuid();
  v_admin_uid uuid:=gen_random_uuid();
  v_invitee_email text:='invitee-'||v_invitee_uid::text||'@example.invalid';
  v_other_email text:='other-'||v_other_uid::text||'@example.invalid';
  v_revoke_email text:='revoke-'||v_invitee_uid::text||'@example.invalid';
  v_owner_invite_email text:='owner-invite-'||v_owner::text||'@example.invalid';
  v_admin_email text:='invite-admin-'||v_admin_uid::text||'@example.invalid';
  v_invite jsonb;
  v_invite_replay jsonb;
  v_invite_list jsonb;
  v_accepted jsonb;
  v_accept_replay jsonb;
  v_pending_invite jsonb;
  v_owner_invite jsonb;
  v_admin_invite jsonb;
  v_revoked jsonb;
  v_revoke_replay jsonb;
  v_create_key text:=gen_random_uuid()::text;
  v_revoke_key text:=gen_random_uuid()::text;
  v_invitation_audit_count integer;
  v_accept_audit_count integer;
begin
  if has_function_privilege('anon','public.pos_create_organization_invitation(jsonb)','EXECUTE')
     or has_function_privilege('anon','public.pos_accept_organization_invitation(text)','EXECUTE')
     or has_function_privilege('anon','public.pos_list_organization_invitations(uuid)','EXECUTE')
     or has_function_privilege('anon','public.pos_revoke_organization_invitation(jsonb)','EXECUTE') then
    raise exception 'anon_invitation_rpc_execution_must_be_revoked';
  end if;
  if not has_function_privilege('authenticated','public.pos_create_organization_invitation(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_accept_organization_invitation(text)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_list_organization_invitations(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_revoke_organization_invitation(jsonb)','EXECUTE') then
    raise exception 'authenticated_invitation_rpc_grants_missing';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.organization_invitations'::regclass)
     or has_table_privilege('authenticated','public.organization_invitations','SELECT')
     or has_table_privilege('authenticated','public.organization_invitations','INSERT')
     or has_table_privilege('authenticated','public.organization_invitations','UPDATE')
     or has_table_privilege('authenticated','public.organization_invitations','DELETE') then
    raise exception 'organization_invitations_table_must_remain_private';
  end if;

  -- Create a disposable buyer, its one organization and a store.
  perform set_config('request.jwt.claim.sub',v_founder::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_founder::text,'role','authenticated')::text,true);
  v_account:=(public.pos_create_customer_account('Invitation test buyer',v_owner,1)->>'account_id')::uuid;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner::text,'role','authenticated')::text,true);
  v_org:=(public.pos_create_account_organization(v_account,'Invitation test organization')->>'organization_id')::uuid;
  v_store_id:=(public.pos_create_account_store(v_account,'Invitation test store')->>'store_id')::uuid;
  v_actor_uid:=v_owner::text;
  v_actor_email:='invitation-owner-'||v_owner::text||'@example.invalid';

  -- Owner creates an invitation and verifies idempotent replay and secret-free listing.
  v_invite:=public.pos_create_organization_invitation(jsonb_build_object(
    'organization_id',v_org,'email',v_invitee_email,'role','manager',
    'store_ids',jsonb_build_array(v_store_id::text),
    'max_discount_bps',300,'max_refund_minor',150000,'idempotency_key',v_create_key
  ));
  v_invite_replay:=public.pos_create_organization_invitation(jsonb_build_object(
    'organization_id',v_org,'email',v_invitee_email,'role','manager',
    'store_ids',jsonb_build_array(v_store_id::text),
    'max_discount_bps',300,'max_refund_minor',150000,'idempotency_key',v_create_key
  ));
  if coalesce(v_invite->>'token','') !~ '^[0-9a-f]{64}$'
     or v_invite->>'role'<>'manager'
     or v_invite_replay->>'token'<>v_invite->>'token'
     or v_invite_replay->>'replayed'<>'true'
     or (v_invite->>'expires_at')::timestamptz<=now()
     or (v_invite->>'expires_at')::timestamptz>now()+interval '7 days 1 minute' then
    raise exception 'organization_invitation_create_or_idempotency_failed: %',v_invite;
  end if;
  v_invite_list:=public.pos_list_organization_invitations(v_org);
  if not exists(select 1 from jsonb_array_elements(v_invite_list) e(value)
    where e.value->>'id'=v_invite->>'invitation_id' and e.value->>'status'='pending')
     or (v_invite_list->0 ? 'token') or (v_invite_list->0 ? 'token_hash') then
    raise exception 'invitation_list_exposed_secret_or_missing_pending_invite';
  end if;

  -- Owner creates a second pending invitation for revocation and an Owner invitation.
  v_pending_invite:=public.pos_create_organization_invitation(jsonb_build_object(
    'organization_id',v_org,'email',v_revoke_email,'role','cashier',
    'store_ids',jsonb_build_array(v_store_id::text),
    'max_discount_bps',0,'max_refund_minor',0,'idempotency_key',gen_random_uuid()::text
  ));
  v_owner_invite:=public.pos_create_organization_invitation(jsonb_build_object(
    'organization_id',v_org,'email',v_owner_invite_email,'role','owner',
    'store_ids','[]'::jsonb,'max_discount_bps',0,'max_refund_minor',0,
    'idempotency_key',gen_random_uuid()::text
  ));
  v_admin_invite:=public.pos_create_organization_invitation(jsonb_build_object(
    'organization_id',v_org,'email',v_admin_email,'role','admin',
    'store_ids','[]'::jsonb,'max_discount_bps',0,'max_refund_minor',0,
    'idempotency_key',gen_random_uuid()::text
  ));

  -- Invitee accepts and replays; the assigned store scope is preserved.
  perform set_config('request.jwt.claim.sub',v_invitee_uid::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_invitee_uid::text,'email',v_invitee_email,'role','authenticated'
  )::text,true);
  v_accepted:=public.pos_accept_organization_invitation(v_invite->>'token');
  v_accept_replay:=public.pos_accept_organization_invitation(v_invite->>'token');
  if v_accepted->>'organization_id'<>v_org::text
     or v_accepted->>'role'<>'manager'
     or v_accepted->>'is_active'<>'true'
     or v_accept_replay->>'replayed'<>'true'
     or not private.has_store_access(v_org,v_store_id) then
    raise exception 'organization_invitation_acceptance_or_replay_failed: %',v_accepted;
  end if;
  if not exists(select 1 from public.organization_members m
    where m.organization_id=v_org and m.firebase_uid=v_invitee_uid::text
      and m.email=v_invitee_email and m.status='active' and m.is_active
      and m.invited_by=v_actor_uid) then
    raise exception 'invited_member_not_created_with_expected_identity';
  end if;

  -- Manager cannot create, list or revoke invitations.
  begin
    perform public.pos_create_organization_invitation(jsonb_build_object(
      'organization_id',v_org,'email',v_other_email,'role','cashier',
      'store_ids',jsonb_build_array(v_store_id::text),'max_discount_bps',0,'max_refund_minor',0,
      'idempotency_key',gen_random_uuid()::text
    ));
    raise exception 'manager_created_organization_invitation';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.pos_list_organization_invitations(v_org);
    raise exception 'manager_listed_organization_invitations';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.pos_revoke_organization_invitation(jsonb_build_object(
      'organization_id',v_org,'invitation_id',v_pending_invite->>'invitation_id',
      'idempotency_key',gen_random_uuid()::text
    ));
    raise exception 'manager_revoked_organization_invitation';
  exception when insufficient_privilege then null;
  end;

  -- A different identity cannot reuse the accepted token or the token for another email.
  perform set_config('request.jwt.claim.sub',v_other_uid::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_other_uid::text,'email',v_other_email,'role','authenticated'
  )::text,true);
  begin
    perform public.pos_accept_organization_invitation(v_invite->>'token');
    raise exception 'invitation_token_reuse_by_other_user_not_rejected';
  exception when insufficient_privilege then null;
  end;

  -- Owner can revoke a pending invitation, but not an already accepted invitation.
  perform set_config('request.jwt.claim.sub',v_actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_actor_uid,'role','authenticated')::text,true);
  begin
    perform public.pos_revoke_organization_invitation(jsonb_build_object(
      'organization_id',v_org,'invitation_id',v_invite->>'invitation_id',
      'idempotency_key',gen_random_uuid()::text
    ));
    raise exception 'accepted_invitation_revocation_not_rejected';
  exception when check_violation then null;
  end;
  v_revoked:=public.pos_revoke_organization_invitation(jsonb_build_object(
    'organization_id',v_org,'invitation_id',v_pending_invite->>'invitation_id',
    'idempotency_key',v_revoke_key
  ));
  v_revoke_replay:=public.pos_revoke_organization_invitation(jsonb_build_object(
    'organization_id',v_org,'invitation_id',v_pending_invite->>'invitation_id',
    'idempotency_key',v_revoke_key
  ));
  if v_revoked->>'status'<>'revoked' or v_revoke_replay->>'replayed'<>'true' then
    raise exception 'organization_invitation_revocation_or_replay_failed';
  end if;

  -- A revoked invitation cannot be accepted, even when the e-mail matches.
  perform set_config('request.jwt.claim.sub',v_other_uid::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_other_uid::text,'email',v_revoke_email,'role','authenticated'
  )::text,true);
  begin
    perform public.pos_accept_organization_invitation(v_pending_invite->>'token');
    raise exception 'revoked_invitation_acceptance_not_rejected';
  exception when insufficient_privilege then null;
  end;

  -- An Admin cannot revoke an Owner invitation.
  perform set_config('request.jwt.claim.sub',v_admin_uid::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_admin_uid::text,'email',v_admin_email,'role','authenticated'
  )::text,true);
  perform public.pos_accept_organization_invitation(v_admin_invite->>'token');
  begin
    perform public.pos_revoke_organization_invitation(jsonb_build_object(
      'organization_id',v_org,'invitation_id',v_owner_invite->>'invitation_id',
      'idempotency_key',gen_random_uuid()::text
    ));
    raise exception 'admin_revoked_owner_invitation';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',v_actor_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_actor_uid,'role','authenticated')::text,true);
  select count(*) into v_invitation_audit_count from public.audit_logs
  where organization_id=v_org and entity_type='organization_invitation'
    and action in ('organization_invitation.created','organization_invitation.revoked');
  select count(*) into v_accept_audit_count from public.audit_logs
  where organization_id=v_org and entity_type='organization_member'
    and action='organization_invitation.accepted';
  if v_invitation_audit_count<5 or v_accept_audit_count<>2 then
    raise exception 'organization_invitation_audit_missing:%:%',v_invitation_audit_count,v_accept_audit_count;
  end if;
  raise notice 'PASS: invitations, private token, email binding, acceptance, scope, replay, revocation and audit';
end;
$test$;

rollback;
