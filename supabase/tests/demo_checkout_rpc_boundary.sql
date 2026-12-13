-- Rollback-only demo checkout RPC boundary test with a temporary fixture.
-- Creates a batch marker and marks one existing product as demo only inside this
-- transaction; no production storefront flag, product or order is retained.

begin;

create temporary table demo_checkout_fixture on commit drop as
select o.id organization_id,s.id store_id,w.id warehouse_id,p.id product_id,
       z.regions[1] wilaya,coalesce(z.regions[2],'Ain El Turk') commune,u.id::text user_id,null::uuid batch_id
from public.organizations o
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.warehouses w on w.organization_id=o.id and w.store_id=s.id and w.status='active'
join public.products p on p.organization_id=o.id and p.is_active and p.deleted_at is null
join public.delivery_zones z on z.organization_id=o.id and z.is_active
  and z.country_code=o.country_code and cardinality(z.regions)>0
cross join lateral (select id from auth.users order by created_at limit 1) u
where o.status='active' and o.deleted_at is null
order by o.created_at,s.created_at,w.created_at,p.created_at
limit 1;

grant select on demo_checkout_fixture to authenticated;

do $$
declare f record; v_batch uuid;
begin
  select * into f from pg_temp.demo_checkout_fixture;
  if not found then raise exception 'NO_DEMO_CHECKOUT_FIXTURE'; end if;
  insert into public.demo_population_batches(
    organization_id,store_id,batch_key,created_by,status
  ) values (
    f.organization_id,f.store_id,'security-demo-boundary-'||txid_current()::text,
    f.user_id,'active'
  ) returning id into v_batch;

  update pg_temp.demo_checkout_fixture set batch_id=v_batch;
  update public.organizations
  set public_storefront_enabled=true,demo_checkout_enabled=true
  where id=f.organization_id;
  update public.products
  set is_demo=true,demo_population_batch_id=v_batch,is_public=true,
      is_active=true,allow_negative_stock=true
  where organization_id=f.organization_id and id=f.product_id;
end $$;

select set_config('pos_test.uid',(select user_id from pg_temp.demo_checkout_fixture),true);
select set_config('pos_test.context',(
  select jsonb_build_object(
    'organization_id',organization_id,'store_id',store_id,'batch_id',batch_id,
    'product_id',product_id,'wilaya',wilaya,'commune',commune
  )::text from pg_temp.demo_checkout_fixture
),true);
select set_config('request.jwt.claims',(
  select jsonb_build_object(
    'sub',user_id,'role','authenticated','aud','authenticated',
    'email','security-demo@example.invalid'
  )::text from pg_temp.demo_checkout_fixture
),true);
select set_config('request.jwt.claim.sub',(select user_id from pg_temp.demo_checkout_fixture),true);

set local role authenticated;

do $$
declare
  v_ctx jsonb := current_setting('pos_test.context')::jsonb;
  v_org uuid := (v_ctx->>'organization_id')::uuid;
  v_store uuid := (v_ctx->>'store_id')::uuid;
  v_batch uuid := (v_ctx->>'batch_id')::uuid;
  v_product uuid := (v_ctx->>'product_id')::uuid;
  v_wilaya text := v_ctx->>'wilaya';
  v_commune text := v_ctx->>'commune';
  v_request jsonb;
  v_demo_result jsonb;
  v_message text;
  v_rejected boolean := false;
begin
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
    'commune',v_commune,
    'address_line','Rollback-only security test',
    'fulfillment_mode','home_delivery',
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'quantity',1))
  );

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

  v_demo_result := public.pos_create_demo_web_order(
    v_request || jsonb_build_object('demo_batch_id',v_batch)
  );
  if (v_demo_result->>'is_demo')::boolean is distinct from true
     or (v_demo_result->>'demo_batch_id')::uuid is distinct from v_batch then
    raise exception 'demo_checkout_wrapper_lineage_missing';
  end if;
  if nullif(v_demo_result->>'order_id','') is null then
    raise exception 'demo_checkout_order_id_missing';
  end if;
end
$$;

reset role;
rollback;
