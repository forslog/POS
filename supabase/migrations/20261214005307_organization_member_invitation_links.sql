-- Private, one-time, email-bound organization invitations.
create table if not exists public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  email text not null check (email=lower(email)),
  role text not null check (role=any(array['owner','admin','manager','cashier','courier']::text[])),
  store_ids uuid[] not null default '{}'::uuid[],
  max_discount_bps integer not null default 0 check (max_discount_bps between 0 and 10000),
  max_refund_minor bigint not null default 0 check (max_refund_minor>=0),
  token_hash text not null unique,
  invited_by text not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by text,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (accepted_at is null or revoked_at is null),
  check (accepted_at is null or accepted_by is not null)
);
create unique index if not exists organization_invitations_one_open_per_email
  on public.organization_invitations(organization_id,lower(email))
  where accepted_at is null and revoked_at is null;
create index if not exists organization_invitations_org_created_idx
  on public.organization_invitations(organization_id,created_at desc);
create index if not exists organization_invitations_expiry_idx
  on public.organization_invitations(expires_at)
  where accepted_at is null and revoked_at is null;
alter table public.organization_invitations enable row level security;
revoke all on table public.organization_invitations from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.pos_create_organization_invitation(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_email text := lower(trim(coalesce(p_request->>'email','')));
  v_role text := lower(trim(coalesce(p_request->>'role','')));
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_store_ids jsonb := p_request->'store_ids';
  v_discount integer;
  v_refund bigint;
  v_store_count integer;
  v_unique_store_count integer;
  v_store_uuids uuid[];
  v_hash text;
  v_token text;
  v_org_row public.organizations%rowtype;
  v_actor_member public.organization_members%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_invitation public.organization_invitations%rowtype;
  v_result jsonb;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_key is null or v_key !~* '^[0-9a-f-]{36}$'
     or length(v_email)<6 or length(v_email)>254
     or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
     or v_role not in ('owner','admin','manager','cashier','courier')
     or jsonb_typeof(v_store_ids) is distinct from 'array' then
    raise exception 'invalid_organization_invitation_request' using errcode='22023';
  end if;
  begin
    v_discount := (p_request->>'max_discount_bps')::integer;
    v_refund := (p_request->>'max_refund_minor')::bigint;
  exception when others then
    raise exception 'invalid_invitation_limits' using errcode='22023';
  end;
  if v_discount is null or v_discount<0 or v_discount>10000
     or v_refund is null or v_refund<0 or v_refund>9000000000000000 then
    raise exception 'invalid_invitation_limits' using errcode='22023';
  end if;
  if exists(
    select 1 from jsonb_array_elements(v_store_ids) as e(value)
    where jsonb_typeof(e.value) is distinct from 'string'
       or (e.value#>>'{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'invalid_invitation_store_scope' using errcode='22023';
  end if;
  select count(*),count(distinct e.value#>>'{}')
  into v_store_count,v_unique_store_count
  from jsonb_array_elements(v_store_ids) as e(value);
  if v_store_count<>v_unique_store_count then
    raise exception 'duplicate_invitation_store_scope' using errcode='22023';
  end if;
  select coalesce(array_agg((e.value#>>'{}')::uuid),'{}'::uuid[])
  into v_store_uuids from jsonb_array_elements(v_store_ids) as e(value);

  select * into v_org_row from public.organizations o
  where o.id=v_org and o.status='active' and o.deleted_at is null for share;
  if not found then raise exception 'organization_not_active' using errcode='42501'; end if;
  select * into v_actor_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_actor and m.is_active and m.status='active' for share;
  if not found or v_actor_member.role not in ('owner','admin') then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;
  if v_actor_member.role='admin' and v_role in ('owner','admin') then
    raise exception 'admin_cannot_invite_owner_or_admin' using errcode='42501';
  end if;
  if v_role='owner' and v_actor_member.role<>'owner' then
    raise exception 'owner_invitation_requires_owner' using errcode='42501';
  end if;
  if exists(
    select 1 from public.organization_members m
    where m.organization_id=v_org and lower(coalesce(m.email,''))=v_email
      and m.is_active and m.status='active'
  ) then
    raise exception 'email_already_has_active_membership' using errcode='23505';
  end if;
  if v_role in ('manager','cashier','courier') and v_store_count=0 then
    raise exception 'invitation_requires_store_scope' using errcode='22023';
  end if;
  if exists(
    select 1 from unnest(v_store_uuids) as ids(store_id)
    where not exists(
      select 1 from public.stores s
      where s.organization_id=v_org and s.id=ids.store_id
        and s.status='active' and s.deleted_at is null
    )
  ) then
    raise exception 'invitation_store_scope_outside_active_organization' using errcode='22023';
  end if;

  v_hash:=encode(extensions.digest((p_request-'idempotency_key')::text,'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':organization-invitation:'||v_key,63));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash is distinct from v_hash then
      raise exception 'organization_invitation_idempotency_conflict' using errcode='23505';
    end if;
    return v_existing.result||jsonb_build_object('replayed',true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':organization-invitation-email:'||v_email,64));
  update public.organization_invitations
  set revoked_at=now(),updated_at=now()
  where organization_id=v_org and lower(email)=v_email
    and accepted_at is null and revoked_at is null;

  v_token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into public.organization_invitations(
    organization_id,email,role,store_ids,max_discount_bps,max_refund_minor,
    token_hash,invited_by,expires_at
  ) values (
    v_org,v_email,v_role,v_store_uuids,v_discount,v_refund,
    encode(extensions.digest(v_token,'sha256'),'hex'),v_actor,now()+interval '7 days'
  ) returning * into v_invitation;

  v_result:=jsonb_build_object(
    'invitation_id',v_invitation.id,'organization_id',v_org,'email',v_email,
    'role',v_role,'store_ids',to_jsonb(v_store_uuids),
    'max_discount_bps',v_discount,'max_refund_minor',v_refund,
    'token',v_token,'expires_at',v_invitation.expires_at,'replayed',false
  );
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'organization_invitation',v_invitation.id,v_result);
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_actor,'organization_invitation.created','organization_invitation',v_invitation.id,
    jsonb_build_object('email',v_email,'role',v_role,'store_ids',to_jsonb(v_store_uuids),
      'max_discount_bps',v_discount,'max_refund_minor',v_refund,'expires_at',v_invitation.expires_at));
  return v_result;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.pos_accept_organization_invitation(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_email text := lower(trim(coalesce(auth.jwt()->>'email','')));
  v_display_name text := coalesce(
    nullif(auth.jwt()->'user_metadata'->>'full_name',''),
    nullif(auth.jwt()->'user_metadata'->>'name',''),
    nullif(split_part(lower(trim(coalesce(auth.jwt()->>'email',''))),'@',1),'')
  );
  v_token_hash text;
  v_invitation public.organization_invitations%rowtype;
  v_member public.organization_members%rowtype;
  v_member_id uuid;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_email='' or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_organization_invitation_token' using errcode='22023';
  end if;
  v_token_hash:=encode(extensions.digest(p_token,'sha256'),'hex');
  select * into v_invitation from public.organization_invitations i
  where i.token_hash=v_token_hash for update;
  if not found then raise exception 'organization_invitation_not_found' using errcode='P0002'; end if;

  if v_invitation.accepted_at is not null then
    if v_invitation.accepted_by is distinct from v_uid then
      raise exception 'organization_invitation_already_used' using errcode='42501';
    end if;
    select * into v_member from public.organization_members m
    where m.organization_id=v_invitation.organization_id and m.firebase_uid=v_uid;
    if not found then raise exception 'accepted_invitation_member_missing' using errcode='P0002'; end if;
    return jsonb_build_object(
      'organization_id',v_invitation.organization_id,'member_id',v_member.id,
      'role',v_member.role,'status',v_member.status,'is_active',v_member.is_active,
      'store_ids',(select coalesce(jsonb_agg(s.store_id order by s.store_id),'[]'::jsonb)
        from public.member_store_scopes s where s.organization_id=v_invitation.organization_id and s.member_id=v_member.id),
      'replayed',true
    );
  end if;
  if v_invitation.revoked_at is not null then
    raise exception 'organization_invitation_revoked' using errcode='42501';
  end if;
  if v_invitation.expires_at<=now() then
    raise exception 'organization_invitation_expired' using errcode='42501';
  end if;
  if lower(v_invitation.email)<>v_email then
    raise exception 'organization_invitation_email_mismatch' using errcode='42501';
  end if;
  if not exists(select 1 from public.organizations o where o.id=v_invitation.organization_id and o.status='active' and o.deleted_at is null) then
    raise exception 'organization_not_active' using errcode='42501';
  end if;
  if v_invitation.role in ('manager','cashier','courier') and cardinality(v_invitation.store_ids)=0 then
    raise exception 'invitation_store_scope_missing' using errcode='23514';
  end if;
  if exists(
    select 1 from unnest(v_invitation.store_ids) as scope(store_id)
    where not exists(
      select 1 from public.stores s
      where s.organization_id=v_invitation.organization_id and s.id=scope.store_id
        and s.status='active' and s.deleted_at is null
    )
  ) then
    raise exception 'invitation_store_scope_no_longer_active' using errcode='23514';
  end if;

  select * into v_member from public.organization_members m
  where m.organization_id=v_invitation.organization_id and m.firebase_uid=v_uid for update;
  if not found then
    if exists(
      select 1 from public.organization_members m
      where m.organization_id=v_invitation.organization_id and lower(coalesce(m.email,''))=v_email
        and m.firebase_uid<>v_uid
    ) then
      raise exception 'invitation_email_already_linked_to_another_member' using errcode='23505';
    end if;
    insert into public.organization_members(
      organization_id,firebase_uid,email,display_name,role,status,invited_by,joined_at,
      is_active,max_discount_bps,max_refund_minor
    ) values (
      v_invitation.organization_id,v_uid,v_email,v_display_name,v_invitation.role,'active',
      v_invitation.invited_by,now(),true,v_invitation.max_discount_bps,v_invitation.max_refund_minor
    ) returning * into v_member;
  else
    if v_member.is_active and v_member.status='active' then
      raise exception 'member_already_active_in_organization' using errcode='23505';
    end if;
    update public.organization_members
    set email=v_email,display_name=coalesce(v_display_name,display_name),
        role=v_invitation.role,status='active',is_active=true,
        invited_by=v_invitation.invited_by,joined_at=coalesce(joined_at,now()),
        max_discount_bps=v_invitation.max_discount_bps,
        max_refund_minor=v_invitation.max_refund_minor,updated_at=now()
    where organization_id=v_invitation.organization_id and id=v_member.id
    returning * into v_member;
  end if;
  v_member_id:=v_member.id;

  delete from public.member_store_scopes
  where organization_id=v_invitation.organization_id and member_id=v_member_id;
  insert into public.member_store_scopes(organization_id,member_id,store_id)
  select v_invitation.organization_id,v_member_id,scope.store_id
  from unnest(v_invitation.store_ids) as scope(store_id);

  update public.organization_invitations
  set accepted_at=now(),accepted_by=v_uid,updated_at=now()
  where id=v_invitation.id;
  v_result:=jsonb_build_object(
    'organization_id',v_invitation.organization_id,'member_id',v_member_id,
    'role',v_member.role,'status',v_member.status,'is_active',v_member.is_active,
    'store_ids',to_jsonb(v_invitation.store_ids),'replayed',false
  );
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_invitation.organization_id,v_uid,'organization_invitation.accepted','organization_member',v_member_id,
    jsonb_build_object('invitation_id',v_invitation.id,'email',v_email,'role',v_member.role,'store_ids',to_jsonb(v_invitation.store_ids)));
  return v_result;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.pos_list_organization_invitations(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if not exists(
    select 1 from public.organization_members m
    where m.organization_id=p_organization_id and m.firebase_uid=v_uid
      and m.is_active and m.status='active' and m.role in ('owner','admin')
  ) then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',i.id,'email',i.email,'role',i.role,'store_ids',to_jsonb(i.store_ids),
      'max_discount_bps',i.max_discount_bps,'max_refund_minor',i.max_refund_minor,
      'expires_at',i.expires_at,'accepted_at',i.accepted_at,'revoked_at',i.revoked_at,
      'created_at',i.created_at,
      'status',case when i.accepted_at is not null then 'accepted'
        when i.revoked_at is not null then 'revoked'
        when i.expires_at<=now() then 'expired' else 'pending' end
    ) order by i.created_at desc)
    from (
      select * from public.organization_invitations
      where organization_id=p_organization_id
      order by created_at desc limit 100
    ) i
  ),'[]'::jsonb);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.pos_revoke_organization_invitation(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_id uuid := nullif(p_request->>'invitation_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_hash text;
  v_actor public.organization_members%rowtype;
  v_invitation public.organization_invitations%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_id is null or v_key is null or v_key !~* '^[0-9a-f-]{36}$' then
    raise exception 'invalid_invitation_revocation_request' using errcode='22023';
  end if;
  select * into v_actor from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active' for share;
  if not found or v_actor.role not in ('owner','admin') then
    raise exception 'organization_admin_required' using errcode='42501';
  end if;
  select * into v_invitation from public.organization_invitations i
  where i.organization_id=v_org and i.id=v_id for update;
  if not found then raise exception 'organization_invitation_not_found' using errcode='P0002'; end if;

  v_hash:=encode(extensions.digest((p_request-'idempotency_key')::text,'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':organization-invitation-revoke:'||v_key,65));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash is distinct from v_hash then
      raise exception 'organization_invitation_revoke_idempotency_conflict' using errcode='23505';
    end if;
    return v_existing.result||jsonb_build_object('replayed',true);
  end if;
  if v_actor.role='admin' and v_invitation.role in ('owner','admin') then
    raise exception 'admin_cannot_revoke_owner_or_admin_invitation' using errcode='42501';
  end if;
  if v_invitation.accepted_at is not null then
    raise exception 'accepted_invitation_cannot_be_revoked' using errcode='23514';
  end if;
  update public.organization_invitations
  set revoked_at=coalesce(revoked_at,now()),updated_at=now()
  where id=v_invitation.id returning * into v_invitation;
  v_result:=jsonb_build_object('invitation_id',v_invitation.id,'status','revoked','revoked_at',v_invitation.revoked_at,'replayed',false);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'organization_invitation',v_invitation.id,v_result);
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_uid,'organization_invitation.revoked','organization_invitation',v_invitation.id,
    jsonb_build_object('email',v_invitation.email,'role',v_invitation.role),
    jsonb_build_object('email',v_invitation.email,'role',v_invitation.role,'revoked_at',v_invitation.revoked_at));
  return v_result;
end;
$function$
;
revoke all on function public.pos_create_organization_invitation(jsonb) from public,anon;
grant execute on function public.pos_create_organization_invitation(jsonb) to authenticated;
revoke all on function public.pos_accept_organization_invitation(text) from public,anon;
grant execute on function public.pos_accept_organization_invitation(text) to authenticated;
revoke all on function public.pos_list_organization_invitations(uuid) from public,anon;
grant execute on function public.pos_list_organization_invitations(uuid) to authenticated;
revoke all on function public.pos_revoke_organization_invitation(jsonb) from public,anon;
grant execute on function public.pos_revoke_organization_invitation(jsonb) to authenticated;
