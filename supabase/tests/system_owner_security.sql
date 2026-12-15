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
  -- Prefer a non-system organization owner to exercise membership boundaries.
  -- If the disposable database has no such fixture, fall back to any confirmed
  -- non-Founder Auth user and explicitly skip only the membership-specific checks.
  select u.id, u.email, m.id as membership_id, m.organization_id,
         (m.status = 'active' and m.is_active = true) as membership_active
    into v_actor
  from auth.users u
  left join lateral (
    select om.id, om.organization_id, om.status, om.is_active
    from public.organization_members om
    where om.firebase_uid = u.id::text and om.role = 'owner'
    order by (om.status = 'active' and om.is_active = true) desc, om.created_at
    limit 1
  ) m on true
  where not exists (select 1 from private.system_owners so where so.user_id = u.id)
    and u.email_confirmed_at is not null
    and u.deleted_at is null
  order by (m.id is not null) desc, u.created_at
  limit 1;

  if v_actor.id is null then
    raise exception 'test_fixture_missing_non_system_auth_user';
  end if;

  -- User-editable metadata must never grant the global Founder role.
  perform set_config('request.jwt.claims',
    json_build_object(
      'sub', v_actor.id::text,
      'email', v_actor.email,
      'role', 'authenticated',
      'user_metadata', json_build_object('system_owner', true)
    )::text, true);

  if private.is_system_owner() then
    raise exception 'FAIL: user_metadata spoof granted system Owner';
  end if;

  if v_actor.membership_id is not null then
    if v_actor.membership_active then
      if not private.has_org_role(v_actor.organization_id, array['owner']) then
        raise exception 'FAIL: active organization owner lost organization access';
      end if;
    elsif private.has_org_role(v_actor.organization_id, array['owner']) then
      raise exception 'FAIL: suspended organization owner retained organization access';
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
      perform public.pos_assign_organization_admin(v_actor.organization_id,v_actor.email);
    exception when insufficient_privilege then v_blocked := true;
    end;
    if not v_blocked then raise exception 'FAIL: organization owner assigned initial admin through system-only RPC'; end if;
  else
    raise notice 'SKIP organization membership mutation assertions: no non-system organization-owner fixture';
  end if;

  -- These platform-level entry points must reject every non-Founder identity,
  -- even when the test database has no organization membership fixture.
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

  select u.id, u.email, u.email_confirmed_at
    into v_owner
  from private.system_owners so
  join auth.users u on u.id = so.user_id
  where u.email_confirmed_at is not null and u.deleted_at is null
  order by so.created_at
  limit 1;

  if v_owner.id is null then
    raise exception 'test_fixture_missing_confirmed_system_owner';
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_owner.id::text, 'email', v_owner.email, 'role', 'authenticated')::text, true);
    if not private.is_system_owner() then
      raise exception 'FAIL: manually selected system Owner JWT was not recognized';
    end if;

    -- Legacy organization memberships may still exist from before the system-owner
    -- registry was introduced. Remove them only inside this rollback-only test to
    -- prove that global Founder access does not depend on any organization membership.
    delete from public.organization_members where firebase_uid = v_owner.id::text;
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
