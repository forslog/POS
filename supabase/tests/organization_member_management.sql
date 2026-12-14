-- Rollback-only coverage for member roles, suspension and store scopes.
begin;

do $test$
declare
  v_org uuid;
  v_actor_uid text;
  v_actor_member_id uuid;
  v_target_uid uuid:=gen_random_uuid();
  v_admin_uid uuid:=gen_random_uuid();
  v_target_id uuid;
  v_store_id uuid;
  v_other_store_id uuid;
  v_store_ids jsonb;
  v_updated_at timestamptz;
  v_update_request jsonb;
  v_updated jsonb;
  v_replay jsonb;
  v_suspended jsonb;
  v_reactivated jsonb;
  v_key_update text:=gen_random_uuid()::text;
  v_key_suspend text:=gen_random_uuid()::text;
  v_key_reactivate text:=gen_random_uuid()::text;
  v_random_uid uuid:=gen_random_uuid();
begin
  if has_function_privilege('anon','public.pos_update_organization_member(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_update_organization_member(jsonb)','EXECUTE') then
    raise exception 'organization_member_rpc_grants_invalid';
  end if;
  if has_table_privilege('authenticated','public.organization_members','UPDATE')
     or has_table_privilege('authenticated','public.organization_members','INSERT')
     or has_table_privilege('authenticated','public.organization_members','DELETE')
     or has_table_privilege('authenticated','public.member_store_scopes','INSERT')
     or has_table_privilege('authenticated','public.member_store_scopes','DELETE') then
    raise exception 'direct_member_or_scope_mutations_must_remain_revoked';
  end if;

  select m.organization_id,m.firebase_uid,m.id,s.id
  into v_org,v_actor_uid,v_actor_member_id,v_store_id
  from public.organization_members m
  join public.stores s on s.organization_id=m.organization_id and s.status='active' and s.deleted_at is null
  where m.is_active and m.status='active' and m.role in ('owner','admin')
  order by m.created_at,s.created_at limit 1;
  if v_org is null then raise exception 'member_management_owner_fixture_missing'; end if;
  select s.id into v_other_store_id from public.stores s
  where s.organization_id=v_org and s.status='active' and s.deleted_at is null and s.id<>v_store_id
  order by s.created_at limit 1;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_actor_uid,'role','authenticated')::text,true);
  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,is_active,max_discount_bps,max_refund_minor
  ) values (
    v_org,v_target_uid::text,'member-test@example.invalid','Membre test','cashier','active',true,0,0
  ) returning id,updated_at into v_target_id,v_updated_at;

  v_store_ids:=jsonb_build_array(v_store_id::text);
  v_update_request:=jsonb_build_object(
    'organization_id',v_org,'member_id',v_target_id,'idempotency_key',v_key_update,
    'expected_updated_at',v_updated_at,'role','manager','is_active',true,
    'max_discount_bps',500,'max_refund_minor',250000,'store_ids',v_store_ids
  );
  v_updated:=public.pos_update_organization_member(v_update_request);
  v_replay:=public.pos_update_organization_member(v_update_request);
  if v_updated->>'role'<>'manager'
     or v_updated->>'is_active'<>'true'
     or (v_updated->>'max_discount_bps')::integer<>500
     or (v_updated->>'max_refund_minor')::bigint<>250000
     or v_replay->>'replayed'<>'true' then
    raise exception 'member_update_or_idempotency_failed: %',v_updated;
  end if;
  if not exists(select 1 from public.member_store_scopes s
    where s.organization_id=v_org and s.member_id=v_target_id and s.store_id=v_store_id) then
    raise exception 'member_store_scope_not_persisted';
  end if;
  begin
    perform public.pos_update_organization_member(v_update_request||jsonb_build_object('max_discount_bps',600));
    raise exception 'member_update_idempotency_conflict_not_rejected';
  exception when unique_violation then null;
  end;

  begin
    perform public.pos_update_organization_member(jsonb_build_object(
      'organization_id',v_org,'member_id',v_target_id,'idempotency_key',gen_random_uuid()::text,
      'role','cashier','is_active',true,'max_discount_bps',500,'max_refund_minor',250000,
      'store_ids','[]'::jsonb
    ));
    raise exception 'operational_member_without_store_scope_not_rejected';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.pos_update_organization_member(jsonb_build_object(
      'organization_id',v_org,'member_id',v_target_id,'idempotency_key',gen_random_uuid()::text,
      'role','cashier','is_active',true,'max_discount_bps',500,'max_refund_minor',250000,
      'store_ids',jsonb_build_array(gen_random_uuid()::text)
    ));
    raise exception 'foreign_or_missing_store_scope_not_rejected';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.pos_update_organization_member(jsonb_build_object(
      'organization_id',v_org,'member_id',v_target_id,'idempotency_key',gen_random_uuid()::text,
      'expected_updated_at',((v_updated->>'updated_at')::timestamptz+interval '1 second'),
      'role','manager','is_active',true,'max_discount_bps',500,'max_refund_minor',250000,
      'store_ids',v_store_ids
    ));
    raise exception 'member_stale_version_not_rejected';
  exception when serialization_failure then null;
  end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_target_uid::text,'role','authenticated')::text,true);
  if not private.has_store_access(v_org,v_store_id) then
    raise exception 'assigned_member_store_access_not_granted';
  end if;
  if v_other_store_id is not null and private.has_store_access(v_org,v_other_store_id) then
    raise exception 'unassigned_member_store_access_was_granted';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_actor_uid,'role','authenticated')::text,true);
  select updated_at into v_updated_at from public.organization_members where id=v_target_id and organization_id=v_org;
  v_suspended:=public.pos_update_organization_member(jsonb_build_object(
    'organization_id',v_org,'member_id',v_target_id,'idempotency_key',v_key_suspend,
    'expected_updated_at',v_updated_at,'role','manager','is_active',false,
    'max_discount_bps',500,'max_refund_minor',250000,'store_ids','[]'::jsonb
  ));
  if v_suspended->>'status'<>'suspended' or v_suspended->>'is_active'<>'false'
     or (select count(*) from public.member_store_scopes where organization_id=v_org and member_id=v_target_id)<>0 then
    raise exception 'member_suspension_failed';
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_target_uid::text,'role','authenticated')::text,true);
  if private.has_store_access(v_org,v_store_id) then
    raise exception 'suspended_member_kept_store_access';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_actor_uid,'role','authenticated')::text,true);
  select updated_at into v_updated_at from public.organization_members where id=v_target_id and organization_id=v_org;
  v_reactivated:=public.pos_update_organization_member(jsonb_build_object(
    'organization_id',v_org,'member_id',v_target_id,'idempotency_key',v_key_reactivate,
    'expected_updated_at',v_updated_at,'role','cashier','is_active',true,
    'max_discount_bps',0,'max_refund_minor',0,'store_ids',v_store_ids
  ));
  if v_reactivated->>'status'<>'active' or v_reactivated->>'role'<>'cashier' then
    raise exception 'member_reactivation_or_role_change_failed';
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_target_uid::text,'role','authenticated')::text,true);
  if not private.has_store_access(v_org,v_store_id) then
    raise exception 'reactivated_member_store_scope_not_restored';
  end if;

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,is_active,max_discount_bps,max_refund_minor
  ) values (
    v_org,v_admin_uid::text,'admin-test@example.invalid','Admin test','admin','active',true,0,0
  );
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_admin_uid::text,'role','authenticated')::text,true);
  begin
    perform public.pos_update_organization_member(jsonb_build_object(
      'organization_id',v_org,'member_id',v_target_id,'idempotency_key',gen_random_uuid()::text,
      'role','owner','is_active',true,'max_discount_bps',0,'max_refund_minor',0,'store_ids','[]'::jsonb
    ));
    raise exception 'admin_assigned_protected_owner_role';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_actor_uid,'role','authenticated')::text,true);
  begin
    perform public.pos_update_organization_member(jsonb_build_object(
      'organization_id',v_org,'member_id',v_actor_member_id,'idempotency_key',gen_random_uuid()::text,
      'role','owner','is_active',false,'max_discount_bps',0,'max_refund_minor',0,'store_ids','[]'::jsonb
    ));
    raise exception 'owner_self_suspension_not_rejected';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.audit_logs where organization_id=v_org
      and entity_id=v_target_id and action in ('organization_member.updated','organization_member.suspended'))<3 then
    raise exception 'member_management_audit_entries_missing';
  end if;
  raise notice 'PASS: member role, limits, store scopes, suspension, reactivation, owner/admin guards, idempotency and audit';
end;
$test$;

rollback;
