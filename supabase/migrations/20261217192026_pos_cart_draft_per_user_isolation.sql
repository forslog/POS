-- Restrict every POS cart draft read/write to the authenticated staff owner.
create index if not exists pos_cart_drafts_owner_active_idx
  on public.pos_cart_drafts (organization_id, created_by, store_id, register_id, register_session_id, updated_at desc)
  where status in ('open','parked');

create or replace function public.pos_list_cart_drafts(
  p_organization_id uuid,p_store_id uuid,p_register_id uuid,p_register_session_id uuid
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare v_uid text:=auth.uid()::text; v_member public.organization_members%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  select * into v_member from public.organization_members m
  where m.organization_id=p_organization_id and m.firebase_uid=v_uid
    and m.is_active=true and m.status='active' for share;
  if not found or v_member.role not in ('owner','admin','manager','cashier')
     or not private.has_store_access(p_organization_id,p_store_id) then
    raise exception 'cart_draft_permission_denied' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',d.id,'status',d.status,'version',d.version,'customer_name',d.customer_name,
      'items',d.items,'discount_minor',d.discount_minor,'payment_method',d.payment_method,
      'amount_tendered_minor',d.amount_tendered_minor,'idempotency_key',d.idempotency_key,
      'created_at',d.created_at,'updated_at',d.updated_at
    ) order by d.updated_at desc)
    from public.pos_cart_drafts d
    where d.organization_id=p_organization_id and d.store_id=p_store_id
      and d.register_id=p_register_id and d.register_session_id=p_register_session_id
      and d.created_by=v_uid and d.status in ('open','parked')
  ),'[]'::jsonb);
end;
$function$;

create or replace function public.pos_save_cart_draft(p_request jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
  v_uid text:=auth.uid()::text;
  v_org uuid:=nullif(p_request->>'organization_id','')::uuid;
  v_store uuid:=nullif(p_request->>'store_id','')::uuid;
  v_register uuid:=nullif(p_request->>'register_id','')::uuid;
  v_session uuid:=nullif(p_request->>'register_session_id','')::uuid;
  v_id uuid:=nullif(p_request->>'draft_id','')::uuid;
  v_expected integer:=nullif(p_request->>'expected_version','')::integer;
  v_status text:=coalesce(nullif(p_request->>'status',''),'open');
  v_items jsonb:=p_request->'items';
  v_discount bigint:=coalesce((p_request->>'discount_minor')::bigint,0);
  v_tendered bigint:=coalesce((p_request->>'amount_tendered_minor')::bigint,0);
  v_method text:=coalesce(p_request->>'payment_method','cash');
  v_key text:=nullif(btrim(p_request->>'idempotency_key'),'');
  v_hash text;
  v_member public.organization_members%rowtype;
  v_row public.pos_cart_drafts%rowtype;
  v_existing public.pos_cart_drafts%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_store is null or v_register is null or v_session is null
     or v_items is null or jsonb_typeof(v_items)<>'array' or v_status not in ('open','parked')
     or v_discount<0 or v_tendered<0 or v_method not in ('cash','card','mixed')
     or jsonb_array_length(v_items)>500 then
    raise exception 'invalid_cart_draft_request' using errcode='22023';
  end if;
  if v_id is null and (v_key is null or length(v_key)>128) then
    raise exception 'cart_draft_idempotency_key_required' using errcode='22023';
  end if;
  v_hash:=md5(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'register_id',v_register,
    'register_session_id',v_session,'created_by',v_uid,'status',v_status,
    'customer_name',left(coalesce(p_request->>'customer_name',''),200),
    'items',v_items,'discount_minor',v_discount,'payment_method',v_method,
    'amount_tendered_minor',v_tendered
  )::text);
  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid
    and m.is_active=true and m.status='active' for share;
  if not found or v_member.role not in ('owner','admin','manager','cashier')
     or not private.has_store_access(v_org,v_store) then
    raise exception 'cart_draft_permission_denied' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':'||v_register::text||':'||v_session::text,21));
  perform 1 from public.register_sessions rs
  where rs.organization_id=v_org and rs.id=v_session and rs.store_id=v_store
    and rs.register_id=v_register and rs.status='open' for update;
  if not found then raise exception 'open_register_session_required' using errcode='P0002'; end if;
  if exists (
    select 1 from jsonb_array_elements(v_items) x
    where nullif(x->>'product_id','') is null
      or coalesce((x->>'quantity')::numeric,0)<=0
      or coalesce((x->>'quantity')::numeric,0)>1000000
  ) then raise exception 'invalid_cart_draft_line' using errcode='22023'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) x group by x->>'product_id' having count(*)>1)
    then raise exception 'duplicate_cart_draft_product' using errcode='22023'; end if;
  if exists (
    select 1 from jsonb_array_elements(v_items) x
    left join public.products p on p.organization_id=v_org and p.id=(x->>'product_id')::uuid
    where p.id is null or p.is_active is not true or p.deleted_at is not null
  ) then raise exception 'cart_draft_product_unavailable' using errcode='P0002'; end if;

  if v_id is null then
    select * into v_existing from public.pos_cart_drafts d
    where d.organization_id=v_org and d.idempotency_key=v_key for update;
    if found then
      if v_existing.created_by<>v_uid or v_existing.create_payload_hash is distinct from v_hash
        then raise exception 'cart_draft_idempotency_key_collision' using errcode='23505'; end if;
      return jsonb_build_object(
        'id',v_existing.id,'status',v_existing.status,'version',v_existing.version,
        'customer_name',v_existing.customer_name,'items',v_existing.items,
        'discount_minor',v_existing.discount_minor,'payment_method',v_existing.payment_method,
        'amount_tendered_minor',v_existing.amount_tendered_minor,
        'idempotency_key',v_existing.idempotency_key,'updated_at',v_existing.updated_at
      );
    end if;
    insert into public.pos_cart_drafts(
      organization_id,store_id,register_id,register_session_id,created_by,status,
      customer_name,items,discount_minor,payment_method,amount_tendered_minor,idempotency_key,create_payload_hash
    ) values (
      v_org,v_store,v_register,v_session,v_uid,v_status,left(coalesce(p_request->>'customer_name',''),200),
      v_items,v_discount,v_method,v_tendered,v_key,v_hash
    ) returning * into v_row;
  else
    select * into v_row from public.pos_cart_drafts
    where organization_id=v_org and id=v_id and created_by=v_uid for update;
    if not found or v_row.status not in ('open','parked')
      then raise exception 'cart_draft_not_editable' using errcode='55000'; end if;
    if v_row.store_id<>v_store or v_row.register_id<>v_register or v_row.register_session_id<>v_session
      then raise exception 'cart_draft_scope_mismatch' using errcode='42501'; end if;
    if v_expected is null then raise exception 'cart_draft_version_required' using errcode='22023'; end if;
    if v_row.version<>v_expected then
      if v_row.status=v_status
        and v_row.customer_name=left(coalesce(p_request->>'customer_name',''),200)
        and v_row.items=v_items and v_row.discount_minor=v_discount
        and v_row.payment_method=v_method and v_row.amount_tendered_minor=v_tendered then
        return jsonb_build_object(
          'id',v_row.id,'status',v_row.status,'version',v_row.version,
          'customer_name',v_row.customer_name,'items',v_row.items,
          'discount_minor',v_row.discount_minor,'payment_method',v_row.payment_method,
          'amount_tendered_minor',v_row.amount_tendered_minor,
          'idempotency_key',v_row.idempotency_key,'updated_at',v_row.updated_at
        );
      end if;
      raise exception 'cart_draft_version_conflict:%',v_row.version using errcode='40001';
    end if;
    update public.pos_cart_drafts
    set status=v_status,customer_name=left(coalesce(p_request->>'customer_name',''),200),
      items=v_items,discount_minor=v_discount,payment_method=v_method,
      amount_tendered_minor=v_tendered,version=version+1,updated_at=now()
    where organization_id=v_org and id=v_id and created_by=v_uid returning * into v_row;
  end if;
  return jsonb_build_object(
    'id',v_row.id,'status',v_row.status,'version',v_row.version,
    'customer_name',v_row.customer_name,'items',v_row.items,
    'discount_minor',v_row.discount_minor,'payment_method',v_row.payment_method,
    'amount_tendered_minor',v_row.amount_tendered_minor,
    'idempotency_key',v_row.idempotency_key,'updated_at',v_row.updated_at
  );
end;
$function$;

create or replace function public.pos_transition_cart_draft(
  p_organization_id uuid,p_draft_id uuid,p_expected_version integer,p_status text
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_uid text:=auth.uid()::text;
  v_member public.organization_members%rowtype;
  v_row public.pos_cart_drafts%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if p_status is null or p_status not in ('open','parked','cancelled') then
    raise exception 'invalid_cart_draft_status' using errcode='22023';
  end if;
  select * into v_row from public.pos_cart_drafts
  where organization_id=p_organization_id and id=p_draft_id and created_by=v_uid for update;
  if not found or v_row.status not in ('open','parked')
    then raise exception 'cart_draft_not_editable' using errcode='55000'; end if;
  select * into v_member from public.organization_members m
  where m.organization_id=p_organization_id and m.firebase_uid=v_uid
    and m.is_active=true and m.status='active' for share;
  if not found or v_member.role not in ('owner','admin','manager','cashier')
    or not private.has_store_access(p_organization_id,v_row.store_id) then
    raise exception 'cart_draft_permission_denied' using errcode='42501';
  end if;
  if v_row.version<>p_expected_version then
    raise exception 'cart_draft_version_conflict:%',v_row.version using errcode='40001';
  end if;
  if p_status='open' and not exists (
    select 1 from public.register_sessions rs
    where rs.organization_id=p_organization_id and rs.id=v_row.register_session_id and rs.status='open'
  ) then raise exception 'cart_draft_register_session_closed' using errcode='55006'; end if;
  update public.pos_cart_drafts
  set status=p_status,version=version+1,updated_at=now()
  where organization_id=p_organization_id and id=p_draft_id and created_by=v_uid
  returning * into v_row;
  return jsonb_build_object('id',v_row.id,'status',v_row.status,'version',v_row.version);
end;
$function$;

revoke all on function public.pos_list_cart_drafts(uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.pos_list_cart_drafts(uuid,uuid,uuid,uuid) to authenticated;
revoke all on function public.pos_save_cart_draft(jsonb) from public,anon;
grant execute on function public.pos_save_cart_draft(jsonb) to authenticated;
revoke all on function public.pos_transition_cart_draft(uuid,uuid,integer,text) from public,anon;
grant execute on function public.pos_transition_cart_draft(uuid,uuid,integer,text) to authenticated;
