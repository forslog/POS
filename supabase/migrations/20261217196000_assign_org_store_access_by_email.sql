-- Founder and organization admins may assign a confirmed Auth account to an organization and stores.
create or replace function public.pos_assign_organization_member_by_email(p_request jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_email text := lower(btrim(coalesce(p_request->>'email','')));
  v_role text := lower(btrim(coalesce(p_request->>'role','cashier')));
  v_store_ids jsonb := p_request->'store_ids';
  v_target_id uuid;
  v_target_email text;
  v_display_name text;
  v_member public.organization_members%rowtype;
  v_before jsonb;
  v_store_count integer;
  v_unique_store_count integer;
  v_is_founder boolean := private.is_system_owner();
begin
  if v_actor is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or position('@' in v_email)<2
     or position('.' in split_part(v_email,'@',2))<2
     or length(v_email)>320 or v_role not in ('owner','admin','manager','cashier','courier')
     or jsonb_typeof(v_store_ids) is distinct from 'array' then
    raise exception 'invalid_organization_assignment' using errcode='22023';
  end if;
  if not v_is_founder and not exists (
    select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where m.organization_id=v_org and m.firebase_uid=v_actor::text and m.role in ('owner','admin')
      and m.status='active' and m.is_active and o.status='active' and o.deleted_at is null
  ) then raise exception 'organization_admin_required' using errcode='42501'; end if;
  if v_role='owner' and not v_is_founder then
    raise exception 'organization_owner_assignment_founder_only' using errcode='42501';
  end if;
  if not exists(select 1 from public.organizations o where o.id=v_org and o.status='active' and o.deleted_at is null) then
    raise exception 'organization_not_active' using errcode='P0002';
  end if;
  if exists(select 1 from jsonb_array_elements(v_store_ids) e(value)
    where jsonb_typeof(e.value) is distinct from 'string'
       or (e.value#>>'{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'invalid_member_store_scope' using errcode='22023';
  end if;
  select count(*),count(distinct e.value#>>'{}') into v_store_count,v_unique_store_count
  from jsonb_array_elements(v_store_ids) e(value);
  if v_store_count<>v_unique_store_count then raise exception 'duplicate_member_store_scope' using errcode='22023'; end if;
  if v_role in ('manager','cashier','courier') and v_store_count=0 then
    raise exception 'member_requires_at_least_one_store_scope' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(v_store_ids) ids(store_id)
    where not exists(select 1 from public.stores s where s.organization_id=v_org and s.id=ids.store_id::uuid
      and s.status='active' and s.deleted_at is null)) then
    raise exception 'member_store_scope_outside_active_organization' using errcode='22023';
  end if;
  select u.id,u.email,coalesce(u.raw_user_meta_data->>'full_name',u.email)
  into v_target_id,v_target_email,v_display_name
  from auth.users u where lower(u.email)=v_email and u.email_confirmed_at is not null and u.deleted_at is null
  order by u.created_at limit 1;
  if v_target_id is null then raise exception 'confirmed_auth_user_not_found' using errcode='P0002'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':'||v_target_id::text,29));
  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_target_id::text for update;
  if found then
    if v_member.role='owner' and (v_role<>'owner' or not v_is_founder) then
      raise exception 'protected_organization_owner_membership' using errcode='42501';
    end if;
    v_before:=jsonb_build_object('role',v_member.role,'status',v_member.status,'is_active',v_member.is_active,
      'store_ids',coalesce((select jsonb_agg(ms.store_id order by ms.store_id) from public.member_store_scopes ms
        where ms.organization_id=v_org and ms.member_id=v_member.id),'[]'::jsonb));
    update public.organization_members set email=v_target_email,display_name=v_display_name,role=v_role,
      status='active',is_active=true,joined_at=coalesce(joined_at,now()),invited_by=v_actor::text,updated_at=now()
    where id=v_member.id returning * into v_member;
  else
    insert into public.organization_members(organization_id,firebase_uid,email,display_name,role,status,invited_by,joined_at,is_active)
    values(v_org,v_target_id::text,v_target_email,v_display_name,v_role,'active',v_actor::text,now(),true)
    returning * into v_member;
    v_before:=null;
  end if;
  delete from public.member_store_scopes where organization_id=v_org and member_id=v_member.id;
  insert into public.member_store_scopes(organization_id,member_id,store_id)
  select v_org,v_member.id,ids.store_id::uuid from jsonb_array_elements_text(v_store_ids) ids(store_id);

  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_actor::text,'organization.member_assigned','organization_member',v_member.id,v_before,
    jsonb_build_object('user_id',v_target_id,'email',v_target_email,'role',v_role,'status','active',
      'is_active',true,'store_ids',v_store_ids,'assigned_by',case when v_is_founder then 'system_owner' else 'organization_admin' end));
  insert into public.admin_notifications(organization_id,recipient_uid,notification_type,title,message,entity_type,entity_id)
  values(v_org,v_target_id::text,'organization_access_assigned','Accès à une organisation attribué',
    'Un accès à l’organisation vous a été attribué. Connectez-vous pour ouvrir votre espace.',
    'organization_member',v_member.id);
  return jsonb_build_object('ok',true,'member_id',v_member.id,'organization_id',v_org,
    'user_id',v_target_id,'email',v_target_email,'role',v_role,'store_ids',v_store_ids,'is_active',true);
end;
$function$;
revoke all on function public.pos_assign_organization_member_by_email(jsonb) from public,anon;
grant execute on function public.pos_assign_organization_member_by_email(jsonb) to authenticated;
