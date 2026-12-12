-- Rollback-only checkout regression: idempotent creation and one-way private tracking token.
begin;

create temporary table web_order_tracking_fixture on commit drop as
select
  u.id::text as customer_uid,
  u.email as customer_email,
  o.id as organization_id,
  s.id as store_id,
  z.regions[1] as wilaya,
  p.id as product_id,
  p.unit_price_minor
from auth.users u
cross join public.organizations o
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.delivery_zones z on z.organization_id=o.id and z.is_active=true and z.country_code=o.country_code
join public.products p on p.organization_id=o.id and p.is_public=true and p.is_active=true
  and p.is_demo=false and p.deleted_at is null
where o.status='active' and o.deleted_at is null and o.public_storefront_enabled=true
  and cardinality(z.regions)>0
  and (not p.track_stock or p.allow_negative_stock or exists (
    select 1 from public.warehouses w
    join public.stock_balances b on b.organization_id=w.organization_id
      and b.warehouse_id=w.id and b.product_id=p.id and b.variant_id is null
    where w.organization_id=o.id and w.store_id=s.id and w.status='active'
      and b.quantity_on_hand-b.quantity_reserved>=1
  ))
order by u.created_at, o.created_at, p.created_at
limit 1;

grant select on web_order_tracking_fixture to authenticated;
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
  v_receipt_has_plain_token boolean;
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

  select (result ? 'tracking_token') into v_receipt_has_plain_token
  from public.mutation_receipts
  where organization_id=f.organization_id and idempotency_key='web:'||v_key;
  if coalesce(v_receipt_has_plain_token,true) then
    raise exception 'Raw tracking token leaked into mutation receipt';
  end if;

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
rollback;
