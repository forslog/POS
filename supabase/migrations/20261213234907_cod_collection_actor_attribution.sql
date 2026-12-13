alter table public.cod_collections add column recorded_by_uid text not null default 'legacy';

CREATE OR REPLACE FUNCTION public.pos_record_cod_collection(p_order_id uuid, p_amount_minor bigint, p_recipient_name text, p_otp text, p_signature_path text, p_device_id text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_order public.web_orders%rowtype;
  v_secret private.web_order_delivery_secrets%rowtype;
  v_existing public.cod_collections%rowtype;
  v_collection public.cod_collections%rowtype;
  v_payload_hash text;
  v_attempts integer;
  v_new_collected bigint;
  v_payment_status text;
  v_attempts_remaining integer;
begin
  if v_uid is null then
    raise exception using errcode='28000',message='authentication_required';
  end if;
  if p_order_id is null or p_amount_minor is null or p_amount_minor<=0
     or nullif(btrim(p_recipient_name),'') is null or char_length(p_recipient_name)>160
     or p_otp !~ '^[0-9]{4}$'
     or p_device_id is null or char_length(p_device_id)>80
     or p_idempotency_key !~* '^[0-9a-f-]{36}$' then
    raise exception using errcode='22023',message='cod_collection_payload_invalid';
  end if;

  select * into v_order from public.web_orders
  where id=p_order_id
  for update;
  if not found then raise exception using errcode='P0002',message='web_order_not_found'; end if;

  if not (
    private.is_system_owner()
    or private.has_org_role(v_order.organization_id,array['owner','admin','manager','courier']::text[])
  ) then
    raise exception using errcode='42501',message='cod_collection_forbidden';
  end if;
  if not private.is_system_owner()
     and not private.has_org_role(v_order.organization_id,array['owner','admin','manager']::text[])
     and v_order.assigned_courier_uid is distinct from v_uid then
    raise exception using errcode='42501',message='courier_order_scope_forbidden';
  end if;

  v_payload_hash := encode(extensions.digest(
    p_order_id::text || '|' || p_amount_minor::text || '|' || btrim(p_recipient_name)
      || '|' || p_otp || '|' || coalesce(p_signature_path,'') || '|' || coalesce(p_device_id,''),
    'sha256'
  ),'hex');
  select * into v_existing from public.cod_collections
  where organization_id=v_order.organization_id and idempotency_key=p_idempotency_key
  for update;
  if found then
    if v_existing.payload_hash is distinct from v_payload_hash then
      raise exception using errcode='23505',message='cod_idempotency_key_payload_conflict';
    end if;
    return jsonb_build_object(
      'ok',true,'collection',to_jsonb(v_existing),
      'order',jsonb_build_object('id',v_order.id,'status',v_order.status,'delivery_status',v_order.delivery_status,
        'payment_status',v_order.payment_status,'cod_collected_minor',v_order.cod_collected_minor),
      'replayed',true
    );
  end if;

  if v_order.assigned_courier_uid is null then
    raise exception using errcode='22023',message='courier_not_assigned';
  end if;
  if v_order.store_id is null or v_order.delivery_status not in ('out_for_delivery','delivered')
     or v_order.status in ('cancelled','refunded')
     or v_order.payment_status not in ('pending_collection','partially_collected') then
    raise exception using errcode='22023',message='web_order_not_collectible';
  end if;
  if p_amount_minor > greatest(v_order.total_minor-v_order.cod_collected_minor,0) then
    raise exception using errcode='22023',message='cod_amount_exceeds_remaining_balance';
  end if;
  if p_signature_path is null
     or split_part(p_signature_path,'/',1)<>v_order.organization_id::text
     or split_part(p_signature_path,'/',2)<>v_order.id::text
     or split_part(p_signature_path,'/',3)<>p_idempotency_key || '.png'
     or not exists(select 1 from storage.objects so where so.bucket_id='delivery-proofs' and so.name=p_signature_path) then
    raise exception using errcode='22023',message='cod_signature_proof_missing';
  end if;

  select * into v_secret from private.web_order_delivery_secrets
  where organization_id=v_order.organization_id and order_id=v_order.id
  for update;
  if not found then raise exception using errcode='P0002',message='delivery_otp_unavailable'; end if;
  if v_secret.locked_until is not null and v_secret.locked_until>now() then
    return jsonb_build_object('ok',false,'error','delivery_otp_locked','locked_until',v_secret.locked_until);
  end if;
  if encode(extensions.digest(p_otp,'sha256'),'hex') is distinct from v_secret.otp_hash then
    v_attempts := v_secret.otp_attempt_count+1;
    update private.web_order_delivery_secrets
    set otp_attempt_count=v_attempts,
        locked_until=case when v_attempts>=5 then now()+interval '15 minutes' else locked_until end
    where organization_id=v_order.organization_id and order_id=v_order.id;
    v_attempts_remaining := greatest(5-v_attempts,0);
    return jsonb_build_object('ok',false,'error','delivery_otp_invalid','attempts_remaining',v_attempts_remaining);
  end if;

  update private.web_order_delivery_secrets
  set otp_attempt_count=0,locked_until=null
  where organization_id=v_order.organization_id and order_id=v_order.id;

  v_new_collected := v_order.cod_collected_minor+p_amount_minor;
  v_payment_status := case when v_new_collected>=v_order.total_minor then 'collected' else 'partially_collected' end;

  insert into public.cod_collections(
    organization_id,store_id,order_id,courier_uid,recorded_by_uid,amount_minor,idempotency_key,
    device_id,payload_hash,recipient_name,signature_storage_path
  ) values (
    v_order.organization_id,v_order.store_id,v_order.id,v_order.assigned_courier_uid,v_uid,p_amount_minor,p_idempotency_key,
    p_device_id,v_payload_hash,btrim(p_recipient_name),p_signature_path
  ) returning * into v_collection;

  update public.web_orders
  set status='completed',delivery_status='delivered',payment_status=v_payment_status,
      cod_collected_minor=v_new_collected,updated_at=now()
  where organization_id=v_order.organization_id and id=v_order.id
  returning * into v_order;

  insert into public.web_order_tracking_events(
    organization_id,order_id,event_type,order_status,delivery_status,description,
    location_label,actor_uid,is_customer_visible,is_demo,demo_population_batch_id
  ) values (
    v_order.organization_id,v_order.id,'delivery_status_changed',v_order.status,v_order.delivery_status,
    'Paiement à la livraison encaissé : ' || p_amount_minor::text || ' centimes auprès de ' || btrim(p_recipient_name),
    nullif(concat_ws(', ',v_order.address_snapshot->>'commune',v_order.address_snapshot->>'wilaya'),''),
    v_uid,true,v_order.is_demo,v_order.demo_population_batch_id
  );

  insert into public.audit_logs(
    organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data
  ) values (
    v_order.organization_id,v_order.store_id,v_uid,'cod.collection.recorded','cod_collection',v_collection.id,
    jsonb_build_object('order_id',v_order.id,'amount_minor',p_amount_minor,'payment_status',v_payment_status,
      'recipient_name',btrim(p_recipient_name),'signature_storage_path',p_signature_path)
  );

  return jsonb_build_object(
    'ok',true,'collection',to_jsonb(v_collection),
    'order',jsonb_build_object('id',v_order.id,'status',v_order.status,'delivery_status',v_order.delivery_status,
      'payment_status',v_order.payment_status,'cod_collected_minor',v_order.cod_collected_minor),
    'replayed',false
  );
end;
$function$
;
