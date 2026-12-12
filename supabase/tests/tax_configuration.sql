-- Rollback-only integration tests for hierarchical VAT and discount-aware sale tax.
-- Execute on a disposable Supabase database or transaction-capable SQL runner.
begin;

do $$
declare
  v_org uuid;
  v_base_tax integer;
  v_category uuid;
  v_product uuid;
  v_tax integer;
  v_version bigint;
begin
  select id, default_tax_bps into v_org, v_base_tax
  from public.organizations order by created_at limit 1;
  if v_org is null then raise exception 'test_fixture_missing_organization'; end if;

  insert into public.categories(organization_id,name,slug,tax_bps)
  values(v_org,'__vat_test_category__','__vat-test-'||substr(gen_random_uuid()::text,1,8),null)
  returning id into v_category;

  insert into public.products(organization_id,sku,name,category,category_id,unit_price_minor,cost_price_minor,tax_bps,tax_bps_override)
  values(v_org,'__VAT_TEST_'||substr(gen_random_uuid()::text,1,8),'__vat_test_product__','__vat_test_category__',v_category,1000,500,1900,null)
  returning id,version into v_product,v_version;

  update public.categories set tax_bps=550 where id=v_category;
  select tax_bps,version into v_tax,v_version from public.products where id=v_product;
  if v_tax<>550 or v_version<>2 then raise exception 'category_propagation_failed'; end if;

  update public.categories set deleted_at=now() where id=v_category;
  select tax_bps,version into v_tax,v_version from public.products where id=v_product;
  if v_tax<>v_base_tax or v_version<>3 then raise exception 'category_archive_propagation_failed'; end if;

  update public.organizations set default_tax_bps=500 where id=v_org;
  select tax_bps,version into v_tax,v_version from public.products where id=v_product;
  if v_tax<>500 or v_version<>4 then raise exception 'global_propagation_failed'; end if;
end
$$;

do $$
declare
  v_org uuid;
  v_store uuid;
  v_register uuid;
  v_warehouse uuid;
  v_session uuid;
  v_actor record;
  v_p1 uuid;
  v_p2 uuid;
  v_subtotal bigint;
  v_discount bigint;
  v_result jsonb;
  v_sale uuid;
  v_line_discount bigint;
  v_line_total bigint;
  v_line_tax bigint;
  v_sale_tax bigint;
begin
  select rs.organization_id,rs.store_id,rs.register_id,w.id,rs.id
    into v_org,v_store,v_register,v_warehouse,v_session
  from public.register_sessions rs
  join public.warehouses w on w.organization_id=rs.organization_id and w.store_id=rs.store_id and w.status='active'
  where rs.status='open'
  order by rs.opened_at desc
  limit 1;
  if v_session is null then
    raise notice 'SKIP sale discount test: no open register session fixture';
    return;
  end if;

  select id into v_p1 from public.products
  where organization_id=v_org and is_active and deleted_at is null
  order by id limit 1;
  select id into v_p2 from public.products
  where organization_id=v_org and is_active and deleted_at is null and id<>v_p1
  order by id limit 1;
  if v_p1 is null or v_p2 is null then
    raise notice 'SKIP sale discount test: two active products are required';
    return;
  end if;

  select u.id,u.email into v_actor
  from auth.users u
  where u.email_confirmed_at is not null
    and u.email is not null
    and not exists (
      select 1 from public.organization_members m
      where m.organization_id=v_org and m.firebase_uid=u.id::text
    )
  order by u.created_at
  limit 1;
  if v_actor.id is null then
    raise notice 'SKIP sale discount test: no confirmed user without a membership in the fixture organization';
    return;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub',v_actor.id::text,'email',v_actor.email,'role','authenticated')::text,true);

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,is_active,max_discount_bps,max_refund_minor
  ) values(v_org,v_actor.id::text,v_actor.email,'VAT test member','admin','active',true,10000,0);

  update public.products set tax_bps_override=500 where organization_id=v_org and id=v_p1;
  select sum(round(p.unit_price_minor)::bigint) into v_subtotal
  from public.products p where p.organization_id=v_org and p.id in (v_p1,v_p2);
  if v_subtotal<=100 then raise notice 'SKIP sale discount test: product subtotal too small'; return; end if;
  v_discount := greatest(1,floor(v_subtotal*0.05)::bigint);

  insert into public.stock_balances(organization_id,warehouse_id,product_id,quantity_on_hand,quantity_reserved)
  values(v_org,v_warehouse,v_p1,100,0),(v_org,v_warehouse,v_p2,100,0)
  on conflict (organization_id,warehouse_id,product_id,variant_id)
  do update set quantity_on_hand=100;

  v_result := public.pos_finalize_sale(jsonb_build_object(
    'organization_id',v_org,'store_id',v_store,'register_id',v_register,
    'warehouse_id',v_warehouse,'register_session_id',v_session,
    'idempotency_key','vat-discount-test-'||substr(gen_random_uuid()::text,1,16),
    'payment_method','card','amount_tendered_minor',v_subtotal-v_discount,
    'discount_minor',v_discount,
    'items',jsonb_build_array(
      jsonb_build_object('product_id',v_p1,'quantity',1),
      jsonb_build_object('product_id',v_p2,'quantity',1)
    )
  ));
  v_sale := (v_result->>'sale_id')::uuid;

  select coalesce(sum(discount_minor),0),coalesce(sum(line_total_minor),0),coalesce(sum(tax_minor),0)
    into v_line_discount,v_line_total,v_line_tax
  from public.sale_lines where organization_id=v_org and sale_id=v_sale;
  select tax_minor into v_sale_tax from public.sales where organization_id=v_org and id=v_sale;

  if v_line_discount<>v_discount then raise exception 'line_discount_allocation_mismatch'; end if;
  if v_line_total<>v_subtotal-v_discount then raise exception 'line_net_total_mismatch'; end if;
  if v_line_tax<>v_sale_tax or v_sale_tax<>(v_result->>'tax_minor')::bigint then
    raise exception 'sale_line_tax_mismatch';
  end if;
  if exists(
    select 1 from public.sale_lines
    where organization_id=v_org and sale_id=v_sale
      and tax_minor <> round(line_total_minor * tax_rate_snapshot / (1 + tax_rate_snapshot))::bigint
  ) then raise exception 'line_tax_not_calculated_on_discounted_gross'; end if;
end
$$;

rollback;
