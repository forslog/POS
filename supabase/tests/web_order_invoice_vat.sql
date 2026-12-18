-- Rollback-only regression for optional invoice VAT on public storefront checkout.
-- Verifies no-invoice totals, invoice VAT, persisted order/line fields, idempotent replay and customer history.
begin;

create temporary table invoice_vat_fixture on commit drop as
select
  u.id::text as customer_uid,
  u.email as customer_email,
  o.id as organization_id,
  s.id as store_id,
  z.regions[1] as wilaya,
  z.regions[2] as commune,
  null::uuid as product_id,
  100000::bigint as unit_price_minor,
  1900::integer as tax_bps
from auth.users u
cross join public.organizations o
join public.stores s on s.organization_id=o.id and s.status='active' and s.deleted_at is null
join public.warehouses w on w.organization_id=o.id and w.store_id=s.id and w.status='active'
join public.delivery_zones z on z.organization_id=o.id and z.is_active=true and z.country_code=o.country_code
where o.status='active' and o.deleted_at is null
  and cardinality(z.regions)>0 and u.email_confirmed_at is not null
order by u.created_at,o.created_at,z.min_order_minor
limit 1;

update public.organizations
set public_storefront_enabled=true
where id=(select organization_id from pg_temp.invoice_vat_fixture);

with inserted as (
  insert into public.products (
    organization_id,sku,name,product_type,unit,track_stock,allow_negative_stock,is_active,
    metadata,category,unit_price_minor,cost_price_minor,tax_bps,allow_offline_sale,is_public,is_demo
  )
  select organization_id,'TEST-INVOICE-'||replace(gen_random_uuid()::text,'-',''),
    'Rollback invoice VAT fixture','standard','pièce',false,false,true,'{}'::jsonb,
    'Test',unit_price_minor,0,tax_bps,false,true,false
  from pg_temp.invoice_vat_fixture
  returning id,organization_id
)
update pg_temp.invoice_vat_fixture f
set product_id=inserted.id
from inserted
where inserted.organization_id=f.organization_id;

create temporary table invoice_vat_results (
  no_invoice_order_id uuid not null,
  invoice_order_id uuid not null
) on commit drop;
grant select on invoice_vat_fixture to authenticated;
grant insert on invoice_vat_results to authenticated;

set local role authenticated;

do $invoice_vat$
declare
  f record;
  v_no_invoice jsonb;
  v_invoice jsonb;
  v_replay jsonb;
  v_history jsonb;
  v_expected_tax bigint;
  v_request jsonb;
  v_no_invoice_id uuid;
  v_invoice_id uuid;
begin
  select * into f from pg_temp.invoice_vat_fixture;
  if not found then raise exception 'INVOICE_VAT_FIXTURE_MISSING'; end if;

  perform set_config('request.jwt.claim.sub',f.customer_uid,true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub',f.customer_uid,'role','authenticated','email',f.customer_email)::text,true);

  v_expected_tax := round(f.unit_price_minor::numeric*f.tax_bps/10000)::bigint;
  v_request := jsonb_build_object(
    'organization_id',f.organization_id,'store_id',f.store_id,
    'idempotency_key','invoice-vat-off-'||txid_current()::text,
    'tracking_token','trk_'||repeat('c',64),
    'customer_name','Invoice VAT rollback test','customer_email',f.customer_email,
    'customer_phone','0000000001','wilaya',f.wilaya,'commune',coalesce(f.commune,'Test'),
    'address_line','Invoice VAT rollback test address','fulfillment_mode','home_delivery',
    'requires_invoice',false,
    'items',jsonb_build_array(jsonb_build_object('product_id',f.product_id,'quantity',1))
  );

  v_no_invoice := public.pos_create_web_order(v_request);
  v_no_invoice_id := (v_no_invoice->>'order_id')::uuid;
  if (v_no_invoice->>'tax_minor')::bigint<>0
     or (v_no_invoice->>'requires_invoice')::boolean is distinct from false
     or (v_no_invoice->>'total_minor')::bigint<>(v_no_invoice->>'subtotal_minor')::bigint+(v_no_invoice->>'shipping_minor')::bigint then
    raise exception 'NO_INVOICE_MUST_NOT_ADD_VAT:%',v_no_invoice;
  end if;

  v_request := jsonb_set(v_request,'{idempotency_key}',to_jsonb('invoice-vat-on-'||txid_current()::text));
  v_request := jsonb_set(v_request,'{tracking_token}',to_jsonb('trk_'||repeat('d',64)));
  v_request := jsonb_set(v_request,'{requires_invoice}','true'::jsonb);
  v_invoice := public.pos_create_web_order(v_request);
  v_invoice_id := (v_invoice->>'order_id')::uuid;

  if (v_invoice->>'tax_minor')::bigint<>v_expected_tax
     or (v_invoice->>'requires_invoice')::boolean is distinct from true
     or (v_invoice->>'total_minor')::bigint<>(v_invoice->>'subtotal_minor')::bigint+v_expected_tax+(v_invoice->>'shipping_minor')::bigint then
    raise exception 'INVOICE_CHECKOUT_VAT_TOTAL_MISMATCH:% expected_tax=%',v_invoice,v_expected_tax;
  end if;

  v_replay := public.pos_create_web_order(v_request);
  if (v_replay->>'order_id')::uuid is distinct from v_invoice_id
     or (v_replay->>'replayed')::boolean is distinct from true
     or (v_replay->>'tax_minor')::bigint<>v_expected_tax then
    raise exception 'INVOICE_CHECKOUT_IDEMPOTENCY_REPLAY_FAILED:%',v_replay;
  end if;

  if not exists(select 1 from public.web_orders o where o.organization_id=f.organization_id and o.id=v_no_invoice_id and o.requires_invoice=false and o.tax_minor=0)
     or not exists(select 1 from public.web_orders o where o.organization_id=f.organization_id and o.id=v_invoice_id and o.requires_invoice=true and o.tax_minor=v_expected_tax) then
    raise exception 'INVOICE_FLAG_OR_TAX_NOT_PERSISTED';
  end if;
  if not exists(select 1 from public.web_order_lines l where l.organization_id=f.organization_id and l.order_id=v_invoice_id and l.tax_minor=v_expected_tax) then
    raise exception 'INVOICE_LINE_TAX_NOT_PERSISTED';
  end if;

  v_history := public.pos_list_my_web_orders();
  if not exists(select 1 from jsonb_array_elements(v_history) x where x->>'id'=v_invoice_id::text and (x->>'requires_invoice')::boolean=true)
     or not exists(select 1 from jsonb_array_elements(v_history) x where x->>'id'=v_no_invoice_id::text and (x->>'requires_invoice')::boolean=false) then
    raise exception 'CUSTOMER_ORDER_HISTORY_INVOICE_FLAG_MISSING';
  end if;

  insert into pg_temp.invoice_vat_results values(v_no_invoice_id,v_invoice_id);
end;
$invoice_vat$;

reset role;
rollback;
