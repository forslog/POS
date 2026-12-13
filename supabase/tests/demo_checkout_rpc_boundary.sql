-- Direct calls to the standard checkout RPC must never bypass the demo checkout gate.
-- Uses an existing active demo batch only. All effects are rolled back.
begin;

select set_config('pos_test.uid', coalesce((select id::text from auth.users order by created_at limit 1), ''), true);
select set_config('pos_test.org', coalesce((
  select o.id::text
  from public.organizations o
  join public.demo_population_batches b on b.organization_id=o.id and b.status in ('active','partial')
  join public.products p on p.organization_id=o.id and p.demo_population_batch_id=b.id
    and p.is_demo=true and p.is_public=true and p.is_active=true and p.deleted_at is null
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  order by o.created_at limit 1
), ''), true);
select set_config('pos_test.batch', coalesce((
  select b.id::text
  from public.organizations o
  join public.demo_population_batches b on b.organization_id=o.id and b.status in ('active','partial')
  join public.products p on p.organization_id=o.id and p.demo_population_batch_id=b.id
    and p.is_demo=true and p.is_public=true and p.is_active=true and p.deleted_at is null
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  order by o.created_at limit 1
), ''), true);
select set_config('pos_test.store', coalesce((
  select b.store_id::text
  from public.organizations o
  join public.demo_population_batches b on b.organization_id=o.id and b.status in ('active','partial')
  join public.products p on p.organization_id=o.id and p.demo_population_batch_id=b.id
    and p.is_demo=true and p.is_public=true and p.is_active=true and p.deleted_at is null
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  order by o.created_at limit 1
), ''), true);
select set_config('pos_test.product', coalesce((
  select p.id::text
  from public.organizations o
  join public.demo_population_batches b on b.organization_id=o.id and b.status in ('active','partial')
  join public.products p on p.organization_id=o.id and p.demo_population_batch_id=b.id
    and p.is_demo=true and p.is_public=true and p.is_active=true and p.deleted_at is null
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  order by o.created_at limit 1
), ''), true);
select set_config('pos_test.wilaya', coalesce((
  select z.regions[1]
  from public.organizations o
  join public.demo_population_batches b on b.organization_id=o.id and b.status in ('active','partial')
  join public.delivery_zones z on z.organization_id=o.id and z.is_active=true
    and z.country_code=o.country_code and cardinality(z.regions)>0
  join public.products p on p.organization_id=o.id and p.demo_population_batch_id=b.id
    and p.is_demo=true and p.is_public=true and p.is_active=true and p.deleted_at is null
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  order by o.created_at limit 1
), ''), true);
select set_config('pos_test.demo_enabled', coalesce((
  select o.demo_checkout_enabled::text
  from public.organizations o
  join public.demo_population_batches b on b.organization_id=o.id and b.status in ('active','partial')
  join public.products p on p.organization_id=o.id and p.demo_population_batch_id=b.id
    and p.is_demo=true and p.is_public=true and p.is_active=true and p.deleted_at is null
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  order by o.created_at limit 1
), 'false'), true);

set local role authenticated;
select set_config('request.jwt.claims',
  jsonb_build_object(
    'sub', current_setting('pos_test.uid'),
    'role', 'authenticated',
    'aud', 'authenticated',
    'email', 'security-demo@example.invalid'
  )::text,
  true
);
select set_config('request.jwt.claim.sub', current_setting('pos_test.uid'), true);

do $$
declare
  v_uid text := current_setting('pos_test.uid', true);
  v_org uuid := nullif(current_setting('pos_test.org', true),'')::uuid;
  v_batch uuid := nullif(current_setting('pos_test.batch', true),'')::uuid;
  v_store uuid := nullif(current_setting('pos_test.store', true),'')::uuid;
  v_product uuid := nullif(current_setting('pos_test.product', true),'')::uuid;
  v_wilaya text := current_setting('pos_test.wilaya', true);
  v_demo_enabled boolean := coalesce(current_setting('pos_test.demo_enabled', true)::boolean,false);
  v_request jsonb;
  v_message text;
  v_rejected boolean := false;
begin
  if coalesce(v_uid,'')='' or v_org is null or v_batch is null or v_store is null
     or v_product is null or coalesce(v_wilaya,'')='' then
    raise notice 'SKIP demo checkout RPC boundary: no eligible existing demo batch/store/zone/user';
    return;
  end if;

  if nullif(current_setting('app.demo_checkout_batch_id',true),'') is not null
     or nullif(current_setting('app.populate_org_id',true),'') is not null then
    raise exception 'unexpected_demo_context_present_before_checkout';
  end if;

  v_request := jsonb_build_object(
    'organization_id',v_org,
    'store_id',v_store,
    'idempotency_key','security-demo-guard-'||gen_random_uuid()::text,
    'tracking_token',repeat('D',48),
    'customer_name','Security boundary rollback',
    'customer_email','security-demo@example.invalid',
    'customer_phone','0000000000',
    'wilaya',v_wilaya,
    'commune','Ain El Turk',
    'address_line','Rollback-only security test',
    'fulfillment_mode','home_delivery',
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1))
  );

  begin
    perform public.pos_create_web_order(v_request);
  exception when insufficient_privilege then
    get stacked diagnostics v_message = message_text;
    if v_message = 'demo_checkout_not_authorized' then
      v_rejected := true;
    else
      raise;
    end if;
  end;
  if not v_rejected then
    raise exception 'direct_standard_checkout_accepted_demo_product';
  end if;

  if not v_demo_enabled then
    v_rejected := false;
    begin
      perform public.pos_create_demo_web_order(
        v_request || jsonb_build_object('demo_batch_id',v_batch)
      );
    exception when insufficient_privilege then
      get stacked diagnostics v_message = message_text;
      if v_message = 'demo_checkout_not_enabled' then
        v_rejected := true;
      else
        raise;
      end if;
    end;
    if not v_rejected then
      raise exception 'demo_checkout_flag_disabled_but_wrapper_accepted';
    end if;
  end if;
end
$$;

reset role;
rollback;
