-- Manual integration test for the system Owner boundary.
-- Run against a disposable Supabase database or with a transaction-capable SQL runner.
-- The script rolls back all attempted writes. It discovers existing test identities dynamically.
begin;

do $$
declare
  v_actor record;
  v_owner record;
  v_org_id uuid;
  v_blocked boolean;
begin
  select u.id, u.email, m.id as membership_id, m.organization_id
    into v_actor
  from auth.users u
  join public.organization_members m on m.firebase_uid = u.id::text
  where m.role = 'owner'
    and u.email is distinct from 'connacri@gmail.com'
  order by u.created_at
  limit 1;

  if v_actor.id is null then
    raise exception 'test_fixture_missing_non_system_org_owner';
  end if;

  perform set_config('request.jwt.claims',
    json_build_object(
      'sub', v_actor.id::text,
      'email', v_actor.email,
      'role', 'authenticated',
      'user_metadata', json_build_object('email', 'connacri@gmail.com')
    )::text, true);

  if private.is_system_owner() then
    raise exception 'FAIL: user_metadata spoof granted system Owner';
  end if;
  if not private.has_org_role(v_actor.organization_id, array['owner']) then
    raise exception 'FAIL: existing organization owner lost organization access';
  end if;

  v_blocked := false;
  begin
    update public.organization_members
      set display_name = 'system-owner-security-test'
      where id = v_actor.membership_id;
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: owner membership UPDATE was not blocked'; end if;

  v_blocked := false;
  begin
    delete from public.organization_members where id = v_actor.membership_id;
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: owner membership DELETE was not blocked'; end if;

  v_blocked := false;
  begin
    insert into public.organization_members(organization_id, firebase_uid, role, status, is_active)
    values (v_actor.organization_id, 'system-owner-security-test', 'owner', 'active', true);
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: owner membership INSERT was not blocked'; end if;

  v_blocked := false;
  begin
    update public.organizations set owner_uid = 'system-owner-security-test'
    where id = v_actor.organization_id;
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: organization owner_uid UPDATE was not blocked'; end if;

  v_blocked := false;
  begin
    perform public.bootstrap_organization(v_actor.id::text, 'Forbidden bootstrap test', null);
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: legacy self-service bootstrap was not blocked'; end if;

  v_blocked := false;
  begin
    perform public.pos_create_organization('Forbidden platform org test');
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: platform organization creation was not blocked'; end if;

  v_blocked := false;
  begin
    perform public.pos_assign_organization_admin(v_actor.organization_id,v_actor.email);
  exception when insufficient_privilege then v_blocked := true;
  end;
  if not v_blocked then raise exception 'FAIL: organization owner assigned initial admin through system-only RPC'; end if;

  -- A forged JWT email is insufficient when the auth.users row does not match it.
  perform set_config('request.jwt.claims',
    json_build_object(
      'sub', v_actor.id::text,
      'email', 'connacri@gmail.com',
      'role', 'authenticated'
    )::text, true);
  if private.is_system_owner() then
    raise exception 'FAIL: JWT email spoof granted system Owner';
  end if;

  select u.id, u.email, u.email_confirmed_at
    into v_owner
  from auth.users u
  where u.email = 'connacri@gmail.com'
  limit 1;

  if v_owner.id is null then
    raise notice 'SKIP positive system Owner test: auth.users identity is not provisioned yet';
  elsif v_owner.email_confirmed_at is null then
    raise exception 'FAIL: unconfirmed system Owner identity must be denied';
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_owner.id::text, 'email', 'connacri@gmail.com', 'role', 'authenticated')::text, true);
    if not private.is_system_owner() then
      raise exception 'FAIL: confirmed system Owner JWT was not recognized';
    end if;
    select id into v_org_id from public.organizations order by created_at limit 1;
    if v_org_id is not null and not private.has_org_role(v_org_id, null) then
      raise exception 'FAIL: system Owner did not receive cross-organization authorization';
    end if;
    if exists(select 1 from public.organization_members where firebase_uid = v_owner.id::text) then
      raise exception 'FAIL: system Owner must not have conventional organization membership';
    end if;
  end if;
end
$$;

rollback;
