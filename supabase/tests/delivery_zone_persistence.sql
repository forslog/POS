begin;

do $test$
declare
  v_org uuid;
  v_owner uuid;
  v_zone jsonb;
  v_updated jsonb;
  v_slug text;
  v_public jsonb;
  v_public_zone jsonb;
  v_wilaya text := 'TEST-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));
  v_commune text := 'COMMUNE-TEST';
  v_unauthorized uuid := gen_random_uuid();
begin
  select o.id,o.slug into v_org,v_slug from public.organizations o
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
    and exists(select 1 from public.stores s where s.organization_id=o.id and s.status='active' and s.deleted_at is null)
  order by o.created_at limit 1;
  select user_id into v_owner from private.system_owners order by created_at limit 1;
  if v_org is null or v_owner is null then raise exception 'test_fixture_missing_active_org_or_system_owner'; end if;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner::text,'role','authenticated')::text,true);
  v_zone := public.pos_upsert_delivery_zone(v_org,jsonb_build_object(
    'wilaya',v_wilaya,'commune','','fee_minor',35000,
    'free_threshold_minor',150000,'min_order_minor',50000,
    'estimated_delay_label','24–48 h','is_active',true
  ));
  if v_zone->>'price_minor' <> '35000' or v_zone->>'free_threshold_minor' <> '150000'
     or v_zone->>'min_order_minor' <> '50000' or v_zone->>'estimated_delay_label' <> '24–48 h'
     or v_zone->>'is_active' <> 'true' or jsonb_array_length(v_zone->'regions') <> 1 then
    raise exception 'zone_insert_values_mismatch';
  end if;
  v_updated := public.pos_upsert_delivery_zone(v_org,jsonb_build_object(
    'zone_id',v_zone->>'id','wilaya',v_wilaya,'commune',v_commune,
    'fee_minor',42000,'free_threshold_minor',300000,'min_order_minor',75000,
    'estimated_delay_label','48–72 h','is_active',true
  ));
  if v_updated->'regions'->>1 <> v_commune
     or v_updated->>'price_minor' <> '42000'
     or v_updated->>'free_threshold_minor' <> '300000'
     or v_updated->>'min_order_minor' <> '75000' then
    raise exception 'zone_specific_update_values_mismatch';
  end if;

  v_public := public.pos_get_public_storefront(v_slug);
  select value into v_public_zone
  from jsonb_array_elements(v_public->'delivery_zones')
  where value->>'id'=v_zone->>'id';
  if v_public_zone is null
     or v_public_zone->>'estimated_delay_label' <> '48–72 h'
     or (v_public_zone->>'free_threshold_minor')::bigint <> 300000
     or (v_public_zone->>'min_order_minor')::bigint <> 75000 then
    raise exception 'public_delivery_zone_terms_missing: %',v_public_zone;
  end if;

  begin
    perform public.pos_upsert_delivery_zone(v_org,jsonb_build_object(
      'wilaya',lower(v_wilaya),'commune',lower(v_commune),'fee_minor',100,
      'free_threshold_minor',null,'min_order_minor',0,'estimated_delay_label','1 jour','is_active',true
    ));
    raise exception 'case_insensitive_duplicate_zone_was_not_rejected';
  exception when unique_violation then null;
  end;

  begin
    perform public.pos_upsert_delivery_zone(v_org,jsonb_build_object(
      'wilaya',v_wilaya,'commune',v_commune,'fee_minor',100,
      'free_threshold_minor',null,'min_order_minor',0,'estimated_delay_label','1 jour','is_active',true
    ));
    raise exception 'duplicate_active_zone_was_not_rejected';
  exception when unique_violation then null;
  end;
  v_updated := public.pos_upsert_delivery_zone(v_org,jsonb_build_object(
    'zone_id',v_zone->>'id','wilaya',v_wilaya,'commune',v_commune,
    'fee_minor',42000,'free_threshold_minor',null,'min_order_minor',0,
    'estimated_delay_label','2–3 jours','is_active',false
  ));
  if v_updated->>'price_minor' <> '42000' or v_updated->>'free_threshold_minor' is not null
     or v_updated->>'is_active' <> 'false' then raise exception 'zone_update_values_mismatch'; end if;
  perform set_config('request.jwt.claim.sub',v_unauthorized::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_unauthorized::text,'role','authenticated')::text,true);
  begin
    perform public.pos_upsert_delivery_zone(v_org,jsonb_build_object(
      'wilaya','Unauthorized','commune','Unauthorized','fee_minor',0,'free_threshold_minor',null,
      'min_order_minor',0,'estimated_delay_label','1 jour','is_active',true
    ));
    raise exception 'unauthorized_zone_write_was_not_rejected';
  exception when insufficient_privilege then null;
  end;
  if has_function_privilege('anon','public.pos_upsert_delivery_zone(uuid,jsonb)','EXECUTE') then raise exception 'anon_must_not_execute_zone_rpc'; end if;
  if not has_function_privilege('authenticated','public.pos_upsert_delivery_zone(uuid,jsonb)','EXECUTE') then raise exception 'authenticated_zone_rpc_grant_missing'; end if;
end;
$test$;

rollback;
