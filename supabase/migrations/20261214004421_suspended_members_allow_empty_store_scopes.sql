-- A suspended operational member may have no active store scope; reactivation still requires one.
CREATE OR REPLACE FUNCTION public.pos_update_organization_member(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_member_id uuid := nullif(p_request->>'member_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_role text := lower(trim(coalesce(p_request->>'role','')));
  v_is_active boolean;
  v_discount integer;
  v_refund bigint;
  v_store_ids jsonb := p_request->'store_ids';
  v_expected_updated_at timestamptz;
  v_hash text;
  v_actor_member public.organization_members%rowtype;
  v_target public.organization_members%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_before jsonb;
  v_result jsonb;
  v_store_count integer;
  v_unique_store_count integer;
  v_active_owner_count integer;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_member_id is null or v_key is null or v_key !~* '^[0-9a-f-]{36}$'
     or v_role not in ('owner','admin','manager','cashier','courier')
     or jsonb_typeof(p_request->'is_active') is distinct from 'boolean'
     or jsonb_typeof(v_store_ids) is distinct from 'array' then
    raise exception 'invalid_organization_member_update' using errcode='22023';
  end if;
  v_is_active := (p_request->>'is_active')::boolean;
  begin
    v_discount := (p_request->>'max_discount_bps')::integer;
    v_refund := (p_request->>'max_refund_minor')::bigint;
  exception when others then
    raise exception 'invalid_member_limits' using errcode='22023';
  end;
  if v_discount is null or v_discount<0 or v_discount>10000
     or v_refund is null or v_refund<0 or v_refund>9000000000000000 then
    raise exception 'invalid_member_limits' using errcode='22023';
  end if;
  if nullif(trim(p_request->>'expected_updated_at'),'') is not null then
    begin
      v_expected_updated_at := (p_request->>'expected_updated_at')::timestamptz;
    exception when others then
      raise exception 'invalid_member_version' using errcode='22023';
    end;
  end if;
  if exists(
    select 1 from jsonb_array_elements(v_store_ids) as e(value)
    where jsonb_typeof(e.value) is distinct from 'string'
       or (e.value#>>'{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'invalid_member_store_scope' using errcode='22023';
  end if;
  select count(*),count(distinct e.value#>>'{}')
  into v_store_count,v_unique_store_count
  from jsonb_array_elements(v_store_ids) as e(value);
  if v_store_count<>v_unique_store_count then
    raise exception 'duplicate_member_store_scope' using errcode='22023';
  end if;

  if not exists(select 1 from public.organizations o where o.id=v_org and o.status='active' and o.deleted_at is null) then
    raise exception 'organization_not_active' using errcode='42501';
  end if;
  select * into v_actor_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_actor and m.is_active and m.status='active' for share;
  if not found or v_actor_member.role not in ('owner','admin') then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;
  select * into v_target from public.organization_members m
  where m.organization_id=v_org and m.id=v_member_id for update;
  if not found then raise exception 'organization_member_not_found' using errcode='P0002'; end if;

  if v_actor_member.role='admin' and (v_target.role in ('owner','admin') or v_role in ('owner','admin')) then
    raise exception 'admin_cannot_manage_owner_or_admin_role' using errcode='42501';
  end if;
  if v_role='owner' and v_actor_member.role<>'owner' then
    raise exception 'owner_role_assignment_requires_owner' using errcode='42501';
  end if;
  if v_target.firebase_uid=v_actor and (not v_is_active or v_role<>v_target.role) then
    raise exception 'self_role_or_suspension_change_forbidden' using errcode='42501';
  end if;
  if v_target.role='owner' and (not v_is_active or v_role<>'owner') then
    select count(*) into v_active_owner_count from public.organization_members m
    where m.organization_id=v_org and m.role='owner' and m.is_active and m.status='active'
      and m.id<>v_target.id;
    if v_active_owner_count=0 then
      raise exception 'cannot_remove_last_active_owner' using errcode='23514';
    end if;
  end if;
  if v_is_active and v_role in ('manager','cashier','courier') and v_store_count=0 then
    raise exception 'member_requires_at_least_one_store_scope' using errcode='22023';
  end if;
  if exists(
    select 1 from jsonb_array_elements_text(v_store_ids) ids(store_id)
    where not exists(
      select 1 from public.stores s
      where s.organization_id=v_org and s.id=ids.store_id::uuid
        and s.status='active' and s.deleted_at is null
    )
  ) then
    raise exception 'member_store_scope_outside_active_organization' using errcode='22023';
  end if;

  v_hash := encode(extensions.digest((p_request-'idempotency_key')::text,'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':organization-member-update:'||v_key,51));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash is distinct from v_hash then
      raise exception 'organization_member_update_idempotency_conflict' using errcode='23505';
    end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;
  if v_expected_updated_at is not null and v_target.updated_at is distinct from v_expected_updated_at then
    raise exception 'organization_member_version_conflict' using errcode='40001';
  end if;

  v_before := jsonb_build_object(
    'role',v_target.role,'status',v_target.status,'is_active',v_target.is_active,
    'max_discount_bps',v_target.max_discount_bps,'max_refund_minor',v_target.max_refund_minor,
    'store_ids',(select coalesce(jsonb_agg(s.store_id order by s.store_id),'[]'::jsonb)
      from public.member_store_scopes s where s.organization_id=v_org and s.member_id=v_target.id)
  );
  update public.organization_members
  set role=v_role,status=case when v_is_active then 'active' else 'suspended' end,
      is_active=v_is_active,max_discount_bps=v_discount,max_refund_minor=v_refund,updated_at=now()
  where organization_id=v_org and id=v_target.id
  returning * into v_target;

  delete from public.member_store_scopes
  where organization_id=v_org and member_id=v_target.id;
  insert into public.member_store_scopes(organization_id,member_id,store_id)
  select v_org,v_target.id,ids.store_id::uuid
  from jsonb_array_elements_text(v_store_ids) ids(store_id);

  v_result := jsonb_build_object(
    'member_id',v_target.id,'organization_id',v_org,'firebase_uid',v_target.firebase_uid,
    'role',v_target.role,'status',v_target.status,'is_active',v_target.is_active,
    'max_discount_bps',v_target.max_discount_bps,'max_refund_minor',v_target.max_refund_minor,
    'store_ids',v_store_ids,'updated_at',v_target.updated_at,'replayed',false
  );
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'organization_member',v_target.id,v_result);
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
  values(
    v_org,v_actor,
    case when v_is_active then 'organization_member.updated' else 'organization_member.suspended' end,
    'organization_member',v_target.id,v_before,
    jsonb_build_object(
      'role',v_target.role,'status',v_target.status,'is_active',v_target.is_active,
      'max_discount_bps',v_target.max_discount_bps,'max_refund_minor',v_target.max_refund_minor,
      'store_ids',v_store_ids
    )
  );
  return v_result;
end;
$function$
;
revoke all on function public.pos_update_organization_member(jsonb) from public,anon;
grant execute on function public.pos_update_organization_member(jsonb) to authenticated;
