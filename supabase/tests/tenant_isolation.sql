-- Multi-tenant RLS isolation regression test.
-- Run against a disposable/staging project or the target project in SQL Editor.
-- All role/JWT changes are transaction-local and the transaction is rolled back.
-- Seeds a temporary confirmed non-system-owner Auth principal in a second
-- organization plus the minimum store/product read fixture. Everything rolls back.

begin;

-- Create a confirmed, non-system-owner Auth principal in the second active
-- organization. It exists only inside this transaction and is rolled back.
do $auth_fixture$
declare
  v_org uuid;
  v_user uuid := gen_random_uuid();
begin
  select o.id into v_org
  from public.organizations o
  where o.status='active' and o.deleted_at is null
  order by o.id desc limit 1;
  if v_org is null then raise exception 'TENANT_TEST_REQUIRES_TWO_ACTIVE_ORGANIZATIONS'; end if;

  insert into auth.users(
    id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,
    created_at,updated_at,is_sso_user,is_anonymous
  ) values(
    v_user,'authenticated','authenticated',
    'tenant-isolation-'||v_user::text||'@example.invalid',now(),
    '{"provider":"email","providers":["email"]}'::jsonb,'{}'::jsonb,
    now(),now(),false,false
  );

  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,is_active,joined_at
  ) values(
    v_org,v_user::text,'tenant-isolation-'||v_user::text||'@example.invalid',
    'Rollback tenant isolation user','admin','active',true,now()
  );
end;
$auth_fixture$;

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
    and not exists (select 1 from private.system_owners so where so.user_id=u.id)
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
    and not exists (select 1 from private.system_owners so where so.user_id=u.id)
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

create temporary table tenant_review_fixture(
  membership_request_id uuid not null,
  role_change_request_id uuid not null
) on commit drop;
grant select on tenant_review_fixture to authenticated;

do $review_fixture$
declare
  v_org uuid := current_setting('pos_test.org_b')::uuid;
  v_requester text := 'tenant-review-rollback-'||txid_current()::text;
  v_membership_request uuid;
  v_role_request uuid;
begin
  insert into public.membership_requests(
    organization_id,requester_uid,requester_email,display_name
  ) values(
    v_org,v_requester,'tenant-review@example.invalid','Tenant review rollback request'
  ) returning id into v_membership_request;

  insert into public.membership_role_change_requests(
    organization_id,requester_uid,previous_role,requested_role,reason
  ) values(
    v_org,v_requester,'cashier','manager','Tenant review rollback test'
  ) returning id into v_role_request;

  insert into pg_temp.tenant_review_fixture values(v_membership_request,v_role_request);
end;
$review_fixture$;

-- Static lock-order assertion: both reviewer RPCs must authorize before FOR UPDATE.
do $review_lock_order$
declare v_def text; v_auth integer; v_lock integer;
begin
  v_def:=pg_get_functiondef('public.pos_review_membership_request(uuid,text,text)'::regprocedure);
  v_auth:=position('if not private.has_org_role' in lower(v_def));
  v_lock:=position('for update' in lower(v_def));
  if v_auth=0 or v_lock=0 or v_auth>v_lock then
    raise exception 'membership_request_review_locks_before_authorization';
  end if;

  v_def:=pg_get_functiondef('public.pos_review_role_change_request(uuid,text)'::regprocedure);
  v_auth:=position('if not private.has_org_role' in lower(v_def));
  v_lock:=position('for update' in lower(v_def));
  if v_auth=0 or v_lock=0 or v_auth>v_lock then
    raise exception 'role_change_review_locks_before_authorization';
  end if;
end;
$review_lock_order$;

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

  -- Account A must not review requests belonging to organization B.
  declare
    v_review record;
    v_message text;
  begin
    select * into v_review from pg_temp.tenant_review_fixture;
    begin
      perform public.pos_review_membership_request(v_review.membership_request_id,'reject',null);
      raise exception 'CROSS_TENANT_MEMBERSHIP_REVIEW_WAS_ACCEPTED';
    exception when insufficient_privilege then
      get stacked diagnostics v_message=message_text;
      if v_message<>'organization_admin_required' then raise; end if;
    end;
    begin
      perform public.pos_review_role_change_request(v_review.role_change_request_id,'reject');
      raise exception 'CROSS_TENANT_ROLE_CHANGE_REVIEW_WAS_ACCEPTED';
    exception when insufficient_privilege then
      get stacked diagnostics v_message=message_text;
      if v_message<>'organization_admin_required' then raise; end if;
    end;
  end;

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
