begin;

do $test$
declare
  v_org uuid; v_store uuid; v_uid text; v_wilaya text; v_commune text; v_batch uuid; v_product uuid;
  v_order jsonb; v_request jsonb; v_invalid jsonb; v_valid jsonb; v_replay jsonb;
  v_reconciliation jsonb; v_replay_reconciliation jsonb;
  v_invalid_key text:=gen_random_uuid()::text; v_valid_key text:=gen_random_uuid()::text;
  v_over_key text:=gen_random_uuid()::text; v_reconcile_key text:=gen_random_uuid()::text;
  v_total bigint; v_amount bigint; v_handed bigint; v_order_id uuid; v_path text;
  v_random_uid uuid:=gen_random_uuid(); v_otp_hash text;
begin
  select o.id,s.id,m.firebase_uid,z.regions[1],coalesce(z.regions[2],'Ain El Turk')
  into v_org,v_store,v_uid,v_wilaya,v_commune
  from public.organizations o
  join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
  join public.warehouses w on w.organization_id=o.id and w.store_id=s.id and w.status='active'
  join public.organization_members m on m.organization_id=o.id and m.is_active=true and m.status='active' and m.role in ('owner','admin')
  join public.delivery_zones z on z.organization_id=o.id and z.is_active and z.country_code=o.country_code and cardinality(z.regions)>0
  where o.status='active' and o.deleted_at is null order by o.created_at limit 1;
  if v_org is null or v_uid is null then raise exception 'cod_test_fixture_missing'; end if;
  perform set_config('request.jwt.claim.sub',v_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_uid,'role','authenticated','email','cod-test@example.invalid')::text,true);

  v_batch := (public.pos_populate_demo_data(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'preset','small',
    'idempotency_key','cod-persist-test-'||gen_random_uuid()::text
  ))->>'batch_id')::uuid;
  update public.organizations set public_storefront_enabled=true where id=v_org;
  perform public.pos_set_demo_checkout_enabled(v_org,true);
  select p.id into v_product from public.products p
  join public.stock_balances b on b.organization_id=p.organization_id and b.product_id=p.id
  where p.organization_id=v_org and p.demo_population_batch_id=v_batch and p.is_demo
    and p.is_public and p.is_active and b.quantity_on_hand-b.quantity_reserved>=1
  order by p.sku limit 1;
  if v_product is null then raise exception 'cod_test_demo_product_missing'; end if;

  v_request := jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'demo_batch_id',v_batch,
    'idempotency_key','cod-checkout-'||gen_random_uuid()::text,
    'tracking_token',repeat('Q',48),'customer_name','COD test client',
    'customer_phone','0550000000','wilaya',v_wilaya,'commune',v_commune,
    'address_line','Adresse test rollback','fulfillment_mode','home_delivery',
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1))
  );
  v_order := public.pos_create_demo_web_order(v_request);
  v_order_id := (v_order->>'order_id')::uuid;
  update public.mutation_receipts
  set result=result-'delivery_otp'
  where organization_id=v_org and idempotency_key=v_request->>'idempotency_key';
  delete from private.web_order_delivery_secrets
  where organization_id=v_org and order_id=v_order_id;
  v_order := public.pos_create_demo_web_order(v_request);
  if coalesce(v_order->>'delivery_otp','') !~ '^[0-9]{4}
  select otp_hash into v_otp_hash from private.web_order_delivery_secrets
  where organization_id=v_org and order_id=v_order_id;
  if v_otp_hash is distinct from encode(extensions.digest(v_order->>'delivery_otp','sha256'),'hex') then
    raise exception 'delivery_otp_hash_not_persisted';
  end if;
  v_total := (v_order->>'total_minor')::bigint;
  v_amount := greatest(1,v_total/2);
  update public.web_orders set assigned_courier_uid=v_uid,delivery_status='out_for_delivery'
  where organization_id=v_org and id=v_order_id;

  v_path := v_org::text||'/'||v_order_id::text||'/'||v_invalid_key||'.png';
  insert into storage.objects(bucket_id,name,owner,metadata)
  values('delivery-proofs',v_path,v_uid::uuid,jsonb_build_object('mimetype','image/png','size',100));
  v_invalid := public.pos_record_cod_collection(v_order_id,v_amount,'Client test','0000',v_path,'sql-test',v_invalid_key);
  if v_invalid->>'ok'<>'false' or v_invalid->>'error'<>'delivery_otp_invalid' then
    raise exception 'invalid_delivery_otp_not_rejected: %',v_invalid;
  end if;

  v_path := v_org::text||'/'||v_order_id::text||'/'||v_valid_key||'.png';
  insert into storage.objects(bucket_id,name,owner,metadata)
  values('delivery-proofs',v_path,v_uid::uuid,jsonb_build_object('mimetype','image/png','size',100));
  v_valid := public.pos_record_cod_collection(v_order_id,v_amount,'Client test',v_order->>'delivery_otp',v_path,'sql-test',v_valid_key);
  if v_valid->>'ok'<>'true' or v_valid->>'replayed'<>'false'
     or v_valid->'collection'->>'courier_uid'<>v_uid
     or v_valid->'collection'->>'recorded_by_uid'<>v_uid
     or v_valid->'order'->>'payment_status'<>'partially_collected'
     or (v_valid->'order'->>'cod_collected_minor')::bigint<>v_amount then
    raise exception 'valid_cod_collection_not_persisted: %',v_valid;
  end if;
  v_replay := public.pos_record_cod_collection(v_order_id,v_amount,'Client test',v_order->>'delivery_otp',v_path,'sql-test',v_valid_key);
  if v_replay->>'replayed'<>'true' or v_replay->'collection'->>'id'<>v_valid->'collection'->>'id' then
    raise exception 'cod_collection_idempotency_replay_failed: %',v_replay;
  end if;

  v_path := v_org::text||'/'||v_order_id::text||'/'||v_over_key||'.png';
  insert into storage.objects(bucket_id,name,owner,metadata)
  values('delivery-proofs',v_path,v_uid::uuid,jsonb_build_object('mimetype','image/png','size',100));
  begin
    perform public.pos_record_cod_collection(v_order_id,v_total,'Client test',v_order->>'delivery_otp',v_path,'sql-test',v_over_key);
    raise exception 'cod_overcollection_not_rejected';
  exception when invalid_parameter_value then null;
  end;

  v_handed := greatest(v_amount-100,0);
  begin
    perform public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,null,gen_random_uuid()::text);
    raise exception 'cod_variance_without_justification_not_rejected';
  exception when invalid_parameter_value then null;
  end;
  v_reconciliation := public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,'Écart de caisse constaté pendant le test rollback.',v_reconcile_key);
  if (v_reconciliation->>'variance_minor')::bigint<>v_handed-v_amount
     or v_reconciliation->>'replayed'<>'false' then
    raise exception 'cod_reconciliation_values_mismatch: %',v_reconciliation;
  end if;
  v_replay_reconciliation := public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,'Écart de caisse constaté pendant le test rollback.',v_reconcile_key);
  if v_replay_reconciliation->>'replayed'<>'true' then
    raise exception 'cod_reconciliation_idempotency_replay_failed';
  end if;
  if exists(select 1 from public.cod_collections where organization_id=v_org and order_id=v_order_id and reconciliation_id is null) then
    raise exception 'cod_collection_not_marked_reconciled';
  end if;

  perform set_config('request.jwt.claim.sub',v_random_uid::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_random_uid::text,'role','authenticated')::text,true);
  begin
    perform public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,'x',gen_random_uuid()::text);
    raise exception 'unauthorized_cod_reconciliation_not_rejected';
  exception when insufficient_privilege then null;
  end;

  if has_function_privilege('anon','public.pos_record_cod_collection(uuid,bigint,text,text,text,text,text)','EXECUTE')
     or has_function_privilege('anon','public.pos_reconcile_courier_cod(uuid,uuid,text,bigint,text,text)','EXECUTE') then
    raise exception 'anon_cod_rpc_execution_must_be_revoked';
  end if;
  if has_table_privilege('authenticated','private.web_order_delivery_secrets','SELECT') then
    raise exception 'delivery_otp_hash_table_must_remain_private';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.courier_reconciliations'::regclass) then
    raise exception 'courier_reconciliations_rls_must_be_enabled';
  end if;
  if (select public from storage.buckets where id='delivery-proofs') is distinct from false then
    raise exception 'delivery_proofs_bucket_must_be_private';
  end if;
end;
$test$;

rollback;
 then
    raise exception 'legacy_delivery_otp_not_reissued_or_invalid: %',v_order;
  end if;
  select otp_hash into v_otp_hash from private.web_order_delivery_secrets
  where organization_id=v_org and order_id=v_order_id;
  if v_otp_hash is distinct from encode(extensions.digest(v_order->>'delivery_otp','sha256'),'hex') then
    raise exception 'delivery_otp_hash_not_persisted';
  end if;
  v_total := (v_order->>'total_minor')::bigint;
  v_amount := greatest(1,v_total/2);
  update public.web_orders set assigned_courier_uid=v_uid,delivery_status='out_for_delivery'
  where organization_id=v_org and id=v_order_id;

  v_path := v_org::text||'/'||v_order_id::text||'/'||v_invalid_key||'.png';
  insert into storage.objects(bucket_id,name,owner,metadata)
  values('delivery-proofs',v_path,v_uid::uuid,jsonb_build_object('mimetype','image/png','size',100));
  v_invalid := public.pos_record_cod_collection(v_order_id,v_amount,'Client test','0000',v_path,'sql-test',v_invalid_key);
  if v_invalid->>'ok'<>'false' or v_invalid->>'error'<>'delivery_otp_invalid' then
    raise exception 'invalid_delivery_otp_not_rejected: %',v_invalid;
  end if;

  v_path := v_org::text||'/'||v_order_id::text||'/'||v_valid_key||'.png';
  insert into storage.objects(bucket_id,name,owner,metadata)
  values('delivery-proofs',v_path,v_uid::uuid,jsonb_build_object('mimetype','image/png','size',100));
  v_valid := public.pos_record_cod_collection(v_order_id,v_amount,'Client test',v_order->>'delivery_otp',v_path,'sql-test',v_valid_key);
  if v_valid->>'ok'<>'true' or v_valid->>'replayed'<>'false'
     or v_valid->'collection'->>'courier_uid'<>v_uid
     or v_valid->'collection'->>'recorded_by_uid'<>v_uid
     or v_valid->'order'->>'payment_status'<>'partially_collected'
     or (v_valid->'order'->>'cod_collected_minor')::bigint<>v_amount then
    raise exception 'valid_cod_collection_not_persisted: %',v_valid;
  end if;
  v_replay := public.pos_record_cod_collection(v_order_id,v_amount,'Client test',v_order->>'delivery_otp',v_path,'sql-test',v_valid_key);
  if v_replay->>'replayed'<>'true' or v_replay->'collection'->>'id'<>v_valid->'collection'->>'id' then
    raise exception 'cod_collection_idempotency_replay_failed: %',v_replay;
  end if;

  v_path := v_org::text||'/'||v_order_id::text||'/'||v_over_key||'.png';
  insert into storage.objects(bucket_id,name,owner,metadata)
  values('delivery-proofs',v_path,v_uid::uuid,jsonb_build_object('mimetype','image/png','size',100));
  begin
    perform public.pos_record_cod_collection(v_order_id,v_total,'Client test',v_order->>'delivery_otp',v_path,'sql-test',v_over_key);
    raise exception 'cod_overcollection_not_rejected';
  exception when invalid_parameter_value then null;
  end;

  v_handed := greatest(v_amount-100,0);
  begin
    perform public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,null,gen_random_uuid()::text);
    raise exception 'cod_variance_without_justification_not_rejected';
  exception when invalid_parameter_value then null;
  end;
  v_reconciliation := public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,'Écart de caisse constaté pendant le test rollback.',v_reconcile_key);
  if (v_reconciliation->>'variance_minor')::bigint<>v_handed-v_amount
     or v_reconciliation->>'replayed'<>'false' then
    raise exception 'cod_reconciliation_values_mismatch: %',v_reconciliation;
  end if;
  v_replay_reconciliation := public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,'Écart de caisse constaté pendant le test rollback.',v_reconcile_key);
  if v_replay_reconciliation->>'replayed'<>'true' then
    raise exception 'cod_reconciliation_idempotency_replay_failed';
  end if;
  if exists(select 1 from public.cod_collections where organization_id=v_org and order_id=v_order_id and reconciliation_id is null) then
    raise exception 'cod_collection_not_marked_reconciled';
  end if;

  perform set_config('request.jwt.claim.sub',v_random_uid::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_random_uid::text,'role','authenticated')::text,true);
  begin
    perform public.pos_reconcile_courier_cod(v_org,v_store,v_uid,v_handed,'x',gen_random_uuid()::text);
    raise exception 'unauthorized_cod_reconciliation_not_rejected';
  exception when insufficient_privilege then null;
  end;

  if has_function_privilege('anon','public.pos_record_cod_collection(uuid,bigint,text,text,text,text,text)','EXECUTE')
     or has_function_privilege('anon','public.pos_reconcile_courier_cod(uuid,uuid,text,bigint,text,text)','EXECUTE') then
    raise exception 'anon_cod_rpc_execution_must_be_revoked';
  end if;
  if has_table_privilege('authenticated','private.web_order_delivery_secrets','SELECT') then
    raise exception 'delivery_otp_hash_table_must_remain_private';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.courier_reconciliations'::regclass) then
    raise exception 'courier_reconciliations_rls_must_be_enabled';
  end if;
  if (select public from storage.buckets where id='delivery-proofs') is distinct from false then
    raise exception 'delivery_proofs_bucket_must_be_private';
  end if;
end;
$test$;

rollback;
