-- Serialize identical reconciliation idempotency keys before reading their receipt.
CREATE OR REPLACE FUNCTION public.pos_reconcile_courier_cod(p_organization_id uuid, p_store_id uuid, p_courier_uid text, p_handed_over_minor bigint, p_justification text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_existing public.courier_reconciliations%rowtype;
  v_reconciliation public.courier_reconciliations%rowtype;
  v_expected bigint;
  v_variance bigint;
  v_ids uuid[];
  v_payload_hash text;
begin
  if v_uid is null then raise exception using errcode='28000',message='authentication_required'; end if;
  if not (private.is_system_owner() or private.has_org_role(p_organization_id,array['owner','admin','manager']::text[])) then
    raise exception using errcode='42501',message='cod_reconciliation_forbidden';
  end if;
  if p_store_id is null or nullif(btrim(p_courier_uid),'') is null
     or p_handed_over_minor is null or p_handed_over_minor<0
     or p_idempotency_key is null or p_idempotency_key !~* '^[0-9a-f-]{36}$'
     or char_length(coalesce(p_justification,''))>1000 then
    raise exception using errcode='22023',message='cod_reconciliation_payload_invalid';
  end if;
  if not exists(select 1 from public.stores s where s.organization_id=p_organization_id and s.id=p_store_id and s.status='active' and s.deleted_at is null) then
    raise exception using errcode='P0002',message='store_not_found_or_inactive';
  end if;

  v_payload_hash := encode(extensions.digest(
    p_organization_id::text || '|' || p_store_id::text || '|' || p_courier_uid || '|'
      || p_handed_over_minor::text || '|' || coalesce(btrim(p_justification),''),
    'sha256'
  ),'hex');
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':cod-reconcile-key:'||p_idempotency_key,78));
  select * into v_existing from public.courier_reconciliations
  where organization_id=p_organization_id and idempotency_key=p_idempotency_key
  for update;
  if found then
    if v_existing.payload_hash is distinct from v_payload_hash then
      raise exception using errcode='23505',message='cod_reconciliation_idempotency_conflict';
    end if;
    return to_jsonb(v_existing) || jsonb_build_object('replayed',true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||p_store_id::text||':'||p_courier_uid,77));
  perform 1 from public.cod_collections c
  where c.organization_id=p_organization_id and c.store_id=p_store_id
    and c.courier_uid=p_courier_uid and c.reconciliation_id is null
  order by c.collected_at
  for update;
  select coalesce(sum(c.amount_minor),0),coalesce(array_agg(c.id order by c.collected_at),array[]::uuid[])
    into v_expected,v_ids
  from public.cod_collections c
  where c.organization_id=p_organization_id and c.store_id=p_store_id
    and c.courier_uid=p_courier_uid and c.reconciliation_id is null;
  if cardinality(v_ids)=0 then raise exception using errcode='P0002',message='nothing_to_reconcile'; end if;
  v_variance := p_handed_over_minor-v_expected;
  if v_variance<>0 and nullif(btrim(coalesce(p_justification,'')),'') is null then
    raise exception using errcode='22023',message='cod_variance_justification_required';
  end if;

  insert into public.courier_reconciliations(
    organization_id,store_id,courier_uid,expected_minor,handed_over_minor,
    variance_minor,justification,verified_by_uid,collection_ids,idempotency_key,payload_hash
  ) values (
    p_organization_id,p_store_id,p_courier_uid,v_expected,p_handed_over_minor,
    v_variance,nullif(btrim(p_justification),''),v_uid,v_ids,p_idempotency_key,v_payload_hash
  ) returning * into v_reconciliation;

  update public.cod_collections
  set reconciliation_id=v_reconciliation.id,reconciled_at=now()
  where organization_id=p_organization_id and id=any(v_ids);

  insert into public.audit_logs(
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    p_organization_id,p_store_id,v_uid,'cod.courier.reconciled','courier_reconciliation',v_reconciliation.id,
    jsonb_build_object('courier_uid',p_courier_uid,'expected_minor',v_expected,
      'handed_over_minor',p_handed_over_minor,'variance_minor',v_variance,'collection_ids',v_ids)
  );

  return to_jsonb(v_reconciliation) || jsonb_build_object('replayed',false);
end;
$function$
;
