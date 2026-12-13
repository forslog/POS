-- Rollback-only regression: disabling the storefront must reject an idempotent replay.
-- This test is expected to FAIL against the pre-patch function and PASS after the patch.
begin;

create temporary table checkout_replay_fixture on commit drop as
select u.id::text customer_uid, u.email customer_email, o.id organization_id,
       s.id store_id, z.regions[1] wilaya, coalesce(z.regions[2], 'Test') commune, null::uuid product_id
from auth.users u
cross join public.organizations o
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.delivery_zones z on z.organization_id=o.id and z.is_active=true and z.country_code=o.country_code
where o.status='active' and o.deleted_at is null and cardinality(z.regions)>0
  and u.email_confirmed_at is not null
order by u.created_at,o.created_at limit 1;

update public.organizations set public_storefront_enabled=true
where id=(select organization_id from pg_temp.checkout_replay_fixture);

with inserted as (
  insert into public.products(organization_id,sku,name,product_type,unit,track_stock,
    allow_negative_stock,is_active,metadata,category,unit_price_minor,cost_price_minor,
    tax_bps,allow_offline_sale,is_public,is_demo)
  select organization_id,'TEST-REPLAY-'||replace(gen_random_uuid()::text,'-',''),
    'Rollback replay fixture','standard','pièce',false,false,true,'{}'::jsonb,'Test',100,0,1900,false,true,false
  from pg_temp.checkout_replay_fixture returning id,organization_id
)
update pg_temp.checkout_replay_fixture f set product_id=i.id
from inserted i where i.organization_id=f.organization_id;

create temporary table checkout_replay_state(
  organization_id uuid not null, customer_uid text not null, customer_email text,
  request jsonb not null, order_id uuid not null
) on commit drop;
grant select on checkout_replay_fixture to authenticated;
grant select,insert on checkout_replay_state to authenticated;

set local role authenticated;
do $$
declare f record; req jsonb; result jsonb; token text := 'trk_'||repeat('a',64); key text := 'disabled-replay-'||txid_current()::text;
begin
  select * into f from pg_temp.checkout_replay_fixture;
  if not found then raise exception 'Fixture unavailable: requires auth user, active store, delivery zone and organization'; end if;
  perform set_config('request.jwt.claim.sub',f.customer_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.customer_uid,'role','authenticated','email',f.customer_email)::text,true);
  req:=jsonb_build_object('organization_id',f.organization_id,'store_id',f.store_id,
    'idempotency_key',key,'tracking_token',token,'customer_name','Replay rollback test',
    'customer_email',f.customer_email,'customer_phone','0000000000','wilaya',f.wilaya,
    'commune',f.commune,'address_line','Rollback-only','fulfillment_mode','home_delivery',
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1)));
  result:=public.pos_create_web_order(req);
  insert into pg_temp.checkout_replay_state values(f.organization_id,f.customer_uid,f.customer_email,req,(result->>'order_id')::uuid);
end;
$$;
reset role;

-- Disable the storefront after the original order has committed inside this test transaction.
update public.organizations set public_storefront_enabled=false
where id=(select organization_id from pg_temp.checkout_replay_state);

set local role authenticated;
do $$
declare f record; result jsonb; rejected boolean:=false; msg text;
begin
  select * into f from pg_temp.checkout_replay_state;
  perform set_config('request.jwt.claim.sub',f.customer_uid,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',f.customer_uid,'role','authenticated','email',f.customer_email)::text,true);
  begin
    result:=public.pos_create_web_order(f.request);
  exception when no_data_found then
    get stacked diagnostics msg=message_text;
    if msg='public_storefront_unavailable' then rejected:=true; else raise; end if;
  end;
  if not rejected then raise exception 'disabled_storefront_idempotency_replay_was_accepted'; end if;
end;
$$;
reset role;
rollback;
