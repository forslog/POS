-- Demo products must never pass through the standard checkout without the
-- transaction-local context established by pos_create_demo_web_order.
-- Exercise both rejection and the valid wrapper path with an existing batch.
-- All changes (including temporarily enabling the feature flag) are rolled back.
begin;

select set_config('pos_test.uid', coalesce((select id::text from auth.users order by created_at limit 1), ''), true);
select set_config('pos_test.context', coalesce((
  select jsonb_build_object(
    'organization_id',o.id,
    'store_id',b.store_id,
    'batch_id',b.id,
    'product_id',p.id,
    'wilaya',z.region
  )::text
  from public.organizations o
  join public.demo_population_batches b
    on b.organization_id=o.id and b.status in ('active','partial')
  join lateral (
    select w.id
    from public.warehouses w
    where w.organization_id=o.id and w.store_id=b.store_id and w.status='active'
    order by w.is_default desc,w.created_at asc limit 1
  ) wh on true
  join lateral (
    select p.id
    from public.products p
    left join public.stock_balances sb
      on sb.organization_id=p.organization_id and sb.product_id=p.id and sb.warehouse_id=wh.id
    where p.organization_id=o.id and p.demo_population_batch_id=b.id
      and p.is_demo=true and p.is_public=true and p.is_active=true and p.deleted_at is null
      and (not p.track_stock or p.allow_negative_stock or coalesce(sb.quantity_on_hand-sb.quantity_reserved,0)>0)
    order by p.created_at limit 1
  ) p on true
  join lateral (
    select z.regions[1] as region
    from public.delivery_zones z
    where z.organization_id=o.id and z.is_active=true
      and z.country_code=o.country_code and cardinality(z.regions)>0
    order by cardinality(z.regions),z.price_minor limit 1
  ) z on true
  where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  order by o.created_at limit 1
), '{}'), true);

update public.organizations
set demo_checkout_enabled=true
where id=nullif(current_setting('pos_test.context')::jsonb->>'organization_id','')::uuid;

select set_config('request.jwt.claims',
  jsonb_build_object(
    'sub',current_setting('pos_test.uid'),
    'role','authenticated',
    'aud','authenticated',
    'email','security-demo@example.invalid'
  )::text,
  true
);
select set_config('request.jwt.claim.sub',current_setting('pos_test.uid'),true);

set local role authenticated;

do $$
declare
  v_uid text := current_setting('pos_test.uid',true);
  v_ctx jsonb := current_setting('pos_test.context',true)::jsonb;
  v_org uuid;
  v_store uuid;
  v_batch uuid;
  v_product uuid;
  v_wilaya text;
  v_request jsonb;
  v_demo_result jsonb;
  v_order_id uuid;
  v_message text;
  v_rejected boolean := false;
begin
  if coalesce(v_uid,'')='' or coalesce(v_ctx->>'organization_id','')='' then
    raise notice 'SKIP demo checkout RPC boundary: no eligible existing demo batch/store/zone/user';
    return;
  end if;

  v_org := (v_ctx->>'organization_id')::uuid;
  v_store := (v_ctx->>'store_id')::uuid;
  v_batch := (v_ctx->>'batch_id')::uuid;
  v_product := (v_ctx->>'product_id')::uuid;
  v_wilaya := v_ctx->>'wilaya';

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

  -- Even with the organization flag temporarily enabled, the standard RPC
  -- must reject a demo item when the dedicated wrapper context is absent.
  begin
    perform public.pos_create_web_order(v_request);
  exception when insufficient_privilege then
    get stacked diagnostics v_message = message_text;
    if v_message='demo_checkout_not_authorized' then
      v_rejected := true;
    else
      raise;
    end if;
  end;
  if not v_rejected then
    raise exception 'direct_standard_checkout_accepted_demo_product';
  end if;

  -- The dedicated wrapper is the only valid route and must preserve batch lineage.
  v_demo_result := public.pos_create_demo_web_order(
    v_request || jsonb_build_object('demo_batch_id',v_batch)
  );
  if (v_demo_result->>'is_demo')::boolean is distinct from true
     or (v_demo_result->>'demo_batch_id')::uuid is distinct from v_batch then
    raise exception 'demo_checkout_wrapper_lineage_missing';
  end if;

  v_order_id := nullif(v_demo_result->>'order_id','')::uuid;
  if v_order_id is null then
    raise exception 'demo_checkout_order_id_missing';
  end if;
  -- The wrapper itself checks the inserted order's is_demo/batch lineage under
  -- SECURITY DEFINER before returning; authenticated RLS intentionally hides
  -- the synthetic demo customer row from the real caller.
end
$$;

reset role;
rollback;
