-- Platform System Owner can manage organization memberships across tenants.
-- The public RPCs expose no direct table writes; every call is checked against the private registry.
create or replace function public.pos_list_platform_organization_members()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_result jsonb;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'organization_id', m.organization_id,
      'organization_name', o.name,
      'firebase_uid', m.firebase_uid,
      'email', m.email,
      'display_name', m.display_name,
      'role', m.role,
      'status', m.status,
      'is_active', m.is_active,
      'max_discount_bps', m.max_discount_bps,
      'max_refund_minor', m.max_refund_minor,
      'updated_at', m.updated_at,
      'store_ids', coalesce((
        select jsonb_agg(ms.store_id order by ms.store_id)
        from public.member_store_scopes ms
        where ms.organization_id = m.organization_id and ms.member_id = m.id
      ), '[]'::jsonb),
      'stores', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
        from public.stores s
        where s.organization_id = m.organization_id
          and s.status = 'active' and s.deleted_at is null
      ), '[]'::jsonb)
    ) order by o.name, m.display_name, m.email
  ), '[]'::jsonb)
  into v_result
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where o.deleted_at is null;

  return v_result;
end;
$function$;

revoke all on function public.pos_list_platform_organization_members() from public, anon;
grant execute on function public.pos_list_platform_organization_members() to authenticated;

create or replace function public.pos_platform_update_organization_member(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_member_id uuid := nullif(p_request->>'member_id','')::uuid;
  v_role text := lower(trim(coalesce(p_request->>'role','')));
  v_is_active boolean;
  v_store_ids jsonb := p_request->'store_ids';
  v_expected_updated_at timestamptz;
  v_target public.organization_members%rowtype;
  v_before jsonb;
  v_store_count integer;
  v_unique_store_count integer;
  v_active_owner_count integer;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;
  if v_org is null or v_member_id is null
     or v_role not in ('owner','admin','manager','cashier','courier')
     or jsonb_typeof(p_request->'is_active') is distinct from 'boolean'
     or jsonb_typeof(v_store_ids) is distinct from 'array' then
    raise exception 'invalid_platform_member_update' using errcode = '22023';
  end if;
  v_is_active := (p_request->>'is_active')::boolean;

  if nullif(trim(p_request->>'expected_updated_at'),'') is not null then
    begin
      v_expected_updated_at := (p_request->>'expected_updated_at')::timestamptz;
    exception when others then
      raise exception 'invalid_member_version' using errcode = '22023';
    end;
  end if;

  if exists (
    select 1 from jsonb_array_elements(v_store_ids) e(value)
    where jsonb_typeof(e.value) is distinct from 'string'
       or (e.value#>>'{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'invalid_member_store_scope' using errcode = '22023';
  end if;
  select count(*), count(distinct e.value#>>'{}')
    into v_store_count, v_unique_store_count
  from jsonb_array_elements(v_store_ids) e(value);
  if v_store_count <> v_unique_store_count then
    raise exception 'duplicate_member_store_scope' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.organizations o
    where o.id = v_org and o.status = 'active' and o.deleted_at is null
  ) then
    raise exception 'organization_not_active' using errcode = '42501';
  end if;

  select * into v_target
  from public.organization_members m
  where m.organization_id = v_org and m.id = v_member_id
  for update;
  if not found then
    raise exception 'organization_member_not_found' using errcode = 'P0002';
  end if;
  if v_target.firebase_uid = v_actor and (not v_is_active or v_role <> v_target.role) then
    raise exception 'self_role_or_suspension_change_forbidden' using errcode = '42501';
  end if;

  if v_target.role = 'owner' and (not v_is_active or v_role <> 'owner') then
    select count(*) into v_active_owner_count
    from public.organization_members m
    where m.organization_id = v_org and m.role = 'owner'
      and m.is_active and m.status = 'active' and m.id <> v_target.id;
    if v_active_owner_count = 0 then
      raise exception 'cannot_remove_last_active_owner' using errcode = '23514';
    end if;
  end if;

  if v_is_active and v_role in ('manager','cashier','courier') and v_store_count = 0 then
    raise exception 'member_requires_at_least_one_store_scope' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(v_store_ids) ids(store_id)
    where not exists (
      select 1 from public.stores s
      where s.organization_id = v_org and s.id = ids.store_id::uuid
        and s.status = 'active' and s.deleted_at is null
    )
  ) then
    raise exception 'member_store_scope_outside_active_organization' using errcode = '22023';
  end if;

  if v_expected_updated_at is not null and v_target.updated_at is distinct from v_expected_updated_at then
    raise exception 'organization_member_version_conflict' using errcode = '40001';
  end if;

  v_before := jsonb_build_object(
    'role', v_target.role,
    'status', v_target.status,
    'is_active', v_target.is_active,
    'store_ids', coalesce((
      select jsonb_agg(ms.store_id order by ms.store_id)
      from public.member_store_scopes ms
      where ms.organization_id = v_org and ms.member_id = v_target.id
    ), '[]'::jsonb)
  );

  update public.organization_members
  set role = v_role,
      status = case when v_is_active then 'active' else 'suspended' end,
      is_active = v_is_active,
      updated_at = now()
  where organization_id = v_org and id = v_target.id
  returning * into v_target;

  delete from public.member_store_scopes
  where organization_id = v_org and member_id = v_target.id;
  insert into public.member_store_scopes(organization_id, member_id, store_id)
  select v_org, v_target.id, ids.store_id::uuid
  from jsonb_array_elements_text(v_store_ids) ids(store_id);

  insert into public.audit_logs(
    organization_id, actor_uid, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_org, v_actor, 'platform.organization_member.updated',
    'organization_member', v_target.id, v_before,
    jsonb_build_object(
      'role', v_target.role,
      'status', v_target.status,
      'is_active', v_target.is_active,
      'store_ids', v_store_ids,
      'managed_by', 'system_owner'
    )
  );

  return jsonb_build_object(
    'member_id', v_target.id,
    'organization_id', v_org,
    'role', v_target.role,
    'status', v_target.status,
    'is_active', v_target.is_active,
    'store_ids', v_store_ids,
    'updated_at', v_target.updated_at
  );
end;
$function$;

revoke all on function public.pos_platform_update_organization_member(jsonb) from public, anon;
grant execute on function public.pos_platform_update_organization_member(jsonb) to authenticated;
