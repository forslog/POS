-- Multi-tenant RLS isolation regression test.
-- Run against a disposable/staging project or the target project in SQL Editor.
-- All role/JWT changes are transaction-local and the transaction is rolled back.
-- This test uses two existing, confirmed Auth users with active memberships
-- in different organizations. It creates or changes no business records.

begin;

do $init$
declare
  v_a record;
  v_b record;
begin
  select o.id as organization_id,
         m.firebase_uid as uid,
         u.email
    into v_a
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  join auth.users u on u.id::text = m.firebase_uid
  where m.is_active = true
    and m.status = 'active'
    and u.email_confirmed_at is not null
  order by o.id, m.firebase_uid
  limit 1;

  if v_a.organization_id is null then
    raise exception 'Isolation test requires one confirmed active Auth member';
  end if;

  select o.id as organization_id,
         m.firebase_uid as uid,
         u.email
    into v_b
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  join auth.users u on u.id::text = m.firebase_uid
  where m.is_active = true
    and m.status = 'active'
    and u.email_confirmed_at is not null
    and o.id <> v_a.organization_id
    and m.firebase_uid <> v_a.uid
  order by o.id, m.firebase_uid
  limit 1;

  if v_b.organization_id is null then
    raise exception 'Isolation test requires two confirmed active Auth users in different organizations';
  end if;

  perform set_config('pos_test.org_a', v_a.organization_id::text, true);
  perform set_config('pos_test.uid_a', v_a.uid, true);
  perform set_config('pos_test.email_a', coalesce(v_a.email, ''), true);
  perform set_config('pos_test.org_b', v_b.organization_id::text, true);
  perform set_config('pos_test.uid_b', v_b.uid, true);
  perform set_config('pos_test.email_b', coalesce(v_b.email, ''), true);
end;
$init$;

-- The second organization currently has no store/product rows. Seed the minimum
-- read fixture inside this transaction so both tenant principals can be tested.
do $seed$
declare
  v_org uuid := current_setting('pos_test.org_b')::uuid;
  v_store uuid;
  v_warehouse uuid;
begin
  select s.id into v_store
  from public.stores s
  where s.organization_id=v_org and s.status='active' and s.deleted_at is null
  order by s.created_at limit 1;
  if v_store is null then
    insert into public.stores(organization_id,code,name)
    values(v_org,'TISO-'||txid_current()::text,'Tenant isolation rollback store')
    returning id into v_store;
  end if;

  if not exists(
    select 1 from public.warehouses w
    where w.organization_id=v_org and w.store_id=v_store and w.status='active'
  ) then
    insert into public.warehouses(organization_id,store_id,code,name)
    values(v_org,v_store,'TISO-WH-'||txid_current()::text,'Tenant isolation rollback warehouse')
    returning id into v_warehouse;
  end if;

  if not exists(
    select 1 from public.products p
    where p.organization_id=v_org and p.is_active and p.deleted_at is null
  ) then
    insert into public.products(
      organization_id,sku,name,track_stock,allow_negative_stock,is_public
    ) values(
      v_org,'TISO-PROD-'||txid_current()::text,
      'Tenant isolation rollback product',false,true,false
    );
  end if;
end;
$seed$;

-- Anonymous clients must not read the organizations table directly.
set local role anon;

do $$
declare
  v_count bigint;
begin
  if has_table_privilege('anon', 'public.organizations', 'SELECT') then
    raise exception 'FAIL: anon still has direct SELECT on organizations';
  end if;

  begin
    execute 'select count(*) from public.organizations' into v_count;
    raise exception 'FAIL: anon direct SELECT unexpectedly succeeded (% rows)', v_count;
  exception
    when insufficient_privilege then
      null;
  end;

  if not has_function_privilege('anon', 'public.pos_list_public_storefronts()', 'EXECUTE')
     or not has_function_privilege('anon', 'public.pos_get_public_storefront(text)', 'EXECUTE') then
    raise exception 'FAIL: public storefront RPC is not executable by anon';
  end if;

  perform public.pos_list_public_storefronts();
end;
$$;

reset role;
set local role authenticated;

-- Account A can see its own organization and no row from organization B.
do $$
declare
  v_org_a uuid := current_setting('pos_test.org_a')::uuid;
  v_org_b uuid := current_setting('pos_test.org_b')::uuid;
  v_uid text := current_setting('pos_test.uid_a');
  v_email text := current_setting('pos_test.email_a');
  v_own bigint;
  v_other bigint;
  v_table text;
  v_count bigint;
  v_tables text[] := array[
    'stores','warehouses','registers','organization_members',
    'products','categories','brands','product_variants','suppliers',
    'purchase_orders','purchase_order_lines','goods_receipts','goods_receipt_lines',
    'sales','sale_lines','stock_movements','stock_balances','web_orders',
    'web_order_lines','web_order_tracking_events','customers','delivery_zones',
    'delivery_orders','return_requests','stock_counts','demo_population_batches',
    'audit_logs','notifications','mutation_receipts'
  ];
begin
  perform set_config('request.jwt.claim.sub', v_uid, true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_uid, 'role', 'authenticated', 'email', v_email)::text, true);

  select count(*) into v_own from public.organizations where id = v_org_a;
  select count(*) into v_other from public.organizations where id = v_org_b;
  if v_own <> 1 or v_other <> 0 then
    raise exception 'FAIL A organizations: own %, foreign %', v_own, v_other;
  end if;

  select count(*) into v_own from public.stores where organization_id = v_org_a;
  if v_own = 0 then raise exception 'FAIL A: own store is not visible'; end if;
  select count(*) into v_own from public.organization_members where organization_id = v_org_a;
  if v_own = 0 then raise exception 'FAIL A: own membership is not visible'; end if;
  select count(*) into v_own from public.products where organization_id = v_org_a;
  if v_own = 0 then raise exception 'FAIL A: own products are not visible'; end if;

  foreach v_table in array v_tables loop
    if to_regclass(format('public.%I', v_table)) is not null
       and exists (
         select 1 from information_schema.columns
         where table_schema='public' and table_name=v_table and column_name='organization_id'
       ) then
      execute format('select count(*) from public.%I where organization_id = $1', v_table)
        into v_count using v_org_b;
      if v_count <> 0 then
        raise exception 'FAIL A cross-tenant read: table %, rows %', v_table, v_count;
      end if;
    end if;
  end loop;
end;
$$;

-- Account B can see its own organization and no row from organization A.
do $$
declare
  v_org_a uuid := current_setting('pos_test.org_a')::uuid;
  v_org_b uuid := current_setting('pos_test.org_b')::uuid;
  v_uid text := current_setting('pos_test.uid_b');
  v_email text := current_setting('pos_test.email_b');
  v_own bigint;
  v_other bigint;
  v_table text;
  v_count bigint;
  v_tables text[] := array[
    'stores','warehouses','registers','organization_members',
    'products','categories','brands','product_variants','suppliers',
    'purchase_orders','purchase_order_lines','goods_receipts','goods_receipt_lines',
    'sales','sale_lines','stock_movements','stock_balances','web_orders',
    'web_order_lines','web_order_tracking_events','customers','delivery_zones',
    'delivery_orders','return_requests','stock_counts','demo_population_batches',
    'audit_logs','notifications','mutation_receipts'
  ];
begin
  perform set_config('request.jwt.claim.sub', v_uid, true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_uid, 'role', 'authenticated', 'email', v_email)::text, true);

  select count(*) into v_own from public.organizations where id = v_org_b;
  select count(*) into v_other from public.organizations where id = v_org_a;
  if v_own <> 1 or v_other <> 0 then
    raise exception 'FAIL B organizations: own %, foreign %', v_own, v_other;
  end if;

  select count(*) into v_own from public.stores where organization_id = v_org_b;
  if v_own = 0 then raise exception 'FAIL B: own store is not visible'; end if;
  select count(*) into v_own from public.organization_members where organization_id = v_org_b;
  if v_own = 0 then raise exception 'FAIL B: own membership is not visible'; end if;
  select count(*) into v_own from public.products where organization_id = v_org_b;
  if v_own = 0 then raise exception 'FAIL B: own products are not visible'; end if;

  foreach v_table in array v_tables loop
    if to_regclass(format('public.%I', v_table)) is not null
       and exists (
         select 1 from information_schema.columns
         where table_schema='public' and table_name=v_table and column_name='organization_id'
       ) then
      execute format('select count(*) from public.%I where organization_id = $1', v_table)
        into v_count using v_org_a;
      if v_count <> 0 then
        raise exception 'FAIL B cross-tenant read: table %, rows %', v_table, v_count;
      end if;
    end if;
  end loop;
end;
$$;

rollback;

-- Success is indicated by completion without an exception and a final ROLLBACK.
