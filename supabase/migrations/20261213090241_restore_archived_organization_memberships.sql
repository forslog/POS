-- Make organization archive/restore genuinely reversible for existing memberships.
create or replace function public.pos_archive_organization(p_organization_id uuid, p_confirmation_slug text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_org public.organizations%rowtype;
  v_actor text := auth.uid()::text;
  v_memberships jsonb;
begin
  if not private.is_system_owner() then raise exception 'system_owner_required' using errcode='42501'; end if;
  if p_organization_id is null or nullif(trim(p_confirmation_slug),'') is null then
    raise exception 'organization_archive_confirmation_required' using errcode='22023';
  end if;
  select * into v_org from public.organizations where id=p_organization_id for update;
  if not found then raise exception 'organization_not_found' using errcode='P0002'; end if;
  if lower(v_org.slug) <> lower(trim(p_confirmation_slug)) then
    raise exception 'organization_slug_confirmation_mismatch' using errcode='22023';
  end if;
  if v_org.deleted_at is not null or v_org.status='archived' then
    return jsonb_build_object('organization_id',v_org.id,'status','archived','already_archived',true);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'is_active',m.is_active,'status',m.status
  ) order by m.id),'[]'::jsonb)
  into v_memberships
  from public.organization_members m where m.organization_id=p_organization_id;
  update public.organizations set status='archived', deleted_at=now(), public_storefront_enabled=false, updated_at=now()
  where id=p_organization_id;
  update public.organization_members set is_active=false, status='suspended', updated_at=now()
  where organization_id=p_organization_id and (is_active=true or status='active');
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(p_organization_id,v_actor,'organization.archived','organization',p_organization_id,
    jsonb_build_object('slug',v_org.slug,'previous_status',v_org.status,'deleted_at',now(),'memberships_snapshot',v_memberships));
  return jsonb_build_object('organization_id',p_organization_id,'slug',v_org.slug,'status','archived',
    'preserved_history',true,'memberships_snapshotted',jsonb_array_length(v_memberships));
end;
$$;

create or replace function public.pos_restore_organization(p_organization_id uuid, p_confirmation_slug text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_org public.organizations%rowtype;
  v_actor text := auth.uid()::text;
  v_snapshot jsonb;
  v_member jsonb;
  v_restored integer := 0;
begin
  if not private.is_system_owner() then raise exception 'system_owner_required' using errcode='42501'; end if;
  select * into v_org from public.organizations where id=p_organization_id for update;
  if not found then raise exception 'organization_not_found' using errcode='P0002'; end if;
  if lower(v_org.slug) <> lower(trim(coalesce(p_confirmation_slug,''))) then
    raise exception 'organization_slug_confirmation_mismatch' using errcode='22023';
  end if;
  if v_org.deleted_at is null and v_org.status='active' then
    return jsonb_build_object('organization_id',v_org.id,'status','active','already_active',true);
  end if;
  select a.after_data->'memberships_snapshot' into v_snapshot
  from public.audit_logs a
  where a.organization_id=p_organization_id and a.entity_type='organization'
    and a.entity_id=p_organization_id and a.action='organization.archived'
  order by a.created_at desc limit 1;
  update public.organizations set status='active', deleted_at=null, updated_at=now() where id=p_organization_id;
  if jsonb_typeof(v_snapshot)='array' then
    for v_member in select value from jsonb_array_elements(v_snapshot)
    loop
      update public.organization_members
      set is_active=coalesce((v_member->>'is_active')::boolean,false),
          status=coalesce(v_member->>'status','suspended'),
          updated_at=now()
      where id=(v_member->>'id')::uuid and organization_id=p_organization_id;
      if found then v_restored := v_restored + 1; end if;
    end loop;
  end if;
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(p_organization_id,v_actor,'organization.restored','organization',p_organization_id,
    jsonb_build_object('slug',v_org.slug,'restored_at',now(),'memberships_restored',v_restored));
  return jsonb_build_object('organization_id',p_organization_id,'slug',v_org.slug,'status','active',
    'memberships_restored',v_restored);
end;
$$;

revoke all on function public.pos_archive_organization(uuid,text) from public,anon,authenticated;
grant execute on function public.pos_archive_organization(uuid,text) to authenticated;
revoke all on function public.pos_restore_organization(uuid,text) from public,anon,authenticated;
grant execute on function public.pos_restore_organization(uuid,text) to authenticated;
