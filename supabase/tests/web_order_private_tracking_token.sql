-- Rollback-only checkout regression: idempotent creation and one-way private tracking token.
begin;

create temporary table web_order_tracking_fixture on commit drop as
select
  u.id::text as customer_uid,
  u.email as customer_email,
  o.id as organization_id,
  s.id as store_id,
  z.regions[1] as wilaya,
  null::uuid as product_id,
  0::bigint as unit_price_minor
from auth.users u
cross join public.organizations o
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.delivery_zones z on z.organization_id=o.id and z.is_active=true and z.country_code=o.country_code
where o.status='active' and o.deleted_at is null
  and cardinality(z.regions)>0 and u.email_confirmed_at is not null
order by u.created_at, o.created_at
limit 1;

-- Build an isolated storefront fixture. The organization flag and product are
-- rolled back with this test; no real storefront is published permanently.
update public.organizations
set public_storefront_enabled=true
where id=(select organization_id from pg_temp.web_order_tracking_fixture);

insert into public.products (
  organization_id,sku,name,product_type,unit,track_stock,allow_negative_stock,is_active,
  metadata,category,unit_price_minor,cost_price_minor,tax_bps,allow_offline_sale,is_public,is_demo
)
select organization_id,'TEST-TRACK-'||replace(gen_random_uuid()::text,'-',''),
  'Rollback tracking fixture','standard','pièce',false,false,true,'{}'::jsonb,
  'Test',100,0,1900,false,true,false
from pg_temp.web_order_tracking_fixture
returning id, unit_price_minor;

update pg_temp.web_order_tracking_fixture f
set product_id=p.id, unit_price_minor=p.unit_price_minor
from public.products p
where p.organization_id=f.organization_id
  and p.sku like 'TEST-TRACK-%'
  and p.name='Rollback tracking fixture'
  and p.id=(select max(p2.id) from public.products p2 where p2.organization_id=f.organization_id and p2.sku like 'TEST-TRACK-%');

create temporary table web_order_tracking_result (
  organization_id uuid not null,
  idempotency_key text not null
) on commit drop;

grant select on web_order_tracking_fixture to authenticated;
grant insert on web_order_tracking_result to authenticated;
set local role authenticated;

do $$
declare
  f record;
  v_token text := 'trk_' || repeat('a',64);
  v_key text := 'tracking-regression-' || txid_current()::text;
  v_request jsonb;
  v_first jsonb;
  v_replay jsonb;
  v_wrong jsonb;
  v_conflict_seen boolean := false;
  v_order_hash text;
begin
  select * into f from pg_temp.web_order_tracking_fixture;
  if not found then
    raise exception 'Fixture unavailable: requires a public storefront, active customer auth user, delivery zone and sellable product';
  end if;
  perform set_config('request.jwt.claim.sub',f.customer_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',f.customer_uid,'role','authenticated','email',f.customer_email)::text,true);

  v_request := jsonb_build_object(
    'organization_id',f.organization_id,
    'store_id',f.store_id,
    'idempotency_key',v_key,
    'tracking_token',v_token,
    'customer_name','Rollback tracking test',
    'customer_email',f.customer_email,
    'customer_phone','0000000000',
    'wilaya',f.wilaya,
    'commune','Test rollback',
    'address_line','Rollback-only test address',
    'fulfillment_mode','home_delivery',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1))
  );

  v_first := public.pos_create_web_order(v_request);
  if v_first->>'tracking_token' is distinct from v_token then
    raise exception 'First checkout did not return the private tracking token';
  end if;
  v_replay := public.pos_create_web_order(v_request);
  if v_replay->>'order_id' is distinct from v_first->>'order_id'
     or v_replay->>'tracking_token' is distinct from v_token
     or v_replay->>'replayed' is distinct from 'true' then
    raise exception 'Checkout retry did not replay the same order and token';
  end if;

  select tracking_token_hash into v_order_hash
  from public.web_orders
  where organization_id=f.organization_id and id=(v_first->>'order_id')::uuid;
  if v_order_hash is distinct from encode(extensions.digest(v_token,'sha256'),'hex') then
    raise exception 'Order does not persist the expected SHA-256 token hash';
  end if;

  insert into pg_temp.web_order_tracking_result(organization_id,idempotency_key)
  values(f.organization_id,'web:'||v_key);

  v_wrong := jsonb_set(v_request,'{tracking_token}',to_jsonb('trk_'||repeat('b',64)));
  begin
    perform public.pos_create_web_order(v_wrong);
  exception when unique_violation then
    v_conflict_seen := true;
  end;
  if not v_conflict_seen then
    raise exception 'Changed tracking token was accepted for an existing idempotency key';
  end if;
end;
$$;

reset role;

-- mutation_receipts is intentionally unavailable to authenticated clients.
-- Inspect it only after returning to the privileged test runner role.
do $
declare
  f record;
  v_receipt_has_plain_token boolean;
begin
  select * into f from pg_temp.web_order_tracking_result;
  select (result ? 'tracking_token') into v_receipt_has_plain_token
  from public.mutation_receipts
  where organization_id=f.organization_id and idempotency_key=f.idempotency_key;
  if coalesce(v_receipt_has_plain_token,true) then
    raise exception 'Raw tracking token leaked into mutation receipt';
  end if;
end;
$;

rollback;
