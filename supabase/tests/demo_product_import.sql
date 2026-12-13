-- Rollback-only integration tests for demo product import and batch cleanup.
-- Verifies auth/role checks, source allow-list, storefront isolation, idempotency,
-- payload collision rejection, and FK preservation during batch cleanup.
begin;

do $$
declare
  v_org_a uuid;
  v_org_b uuid;
  v_owner_a record;
  v_non_owner record;
  v_batch_key text := 'demo-import:' || gen_random_uuid()::text;
  v_cleanup_key text := 'demo-cleanup-' || substr(gen_random_uuid()::text, 1, 16);
  v_import jsonb;
  v_replay jsonb;
  v_cleanup jsonb;
  v_storefront jsonb;
  v_slug text;
  v_prod_unreferenced uuid;
  v_prod_referenced uuid;
  v_store_id uuid;
  v_sale_id uuid;
  v_blocked boolean := false;
begin
  select o.id, o.slug into v_org_a, v_slug
  from public.organizations o
  where o.status = 'active' and o.deleted_at is null
  order by o.created_at
  limit 1;

  if v_org_a is null then
    raise notice 'SKIP demo import test: no active organization fixture';
    return;
  end if;

  select m.firebase_uid, m.email into v_owner_a
  from public.organization_members m
  where m.organization_id = v_org_a
    and m.is_active = true
    and m.status = 'active'
    and m.role in ('owner', 'admin')
  limit 1;

  if v_owner_a.firebase_uid is null then
    raise notice 'SKIP demo import test: no active owner/admin fixture';
    return;
  end if;

  select u.id::text as uid, u.email into v_non_owner
  from auth.users u
  where u.email_confirmed_at is not null
    and u.id::text <> v_owner_a.firebase_uid
    and not exists (
      select 1 from public.organization_members m
      where m.organization_id = v_org_a
        and m.firebase_uid = u.id::text
        and m.role in ('owner', 'admin')
    )
  order by u.created_at
  limit 1;

  -- 1) Anon cannot execute import or cleanup RPCs.
  if has_function_privilege('anon', 'public.pos_import_demo_products(jsonb)', 'EXECUTE') then
    raise exception 'anon_must_not_execute_demo_import';
  end if;
  if has_function_privilege('anon', 'public.pos_cleanup_demo_products(jsonb)', 'EXECUTE') then
    raise exception 'anon_must_not_execute_demo_cleanup';
  end if;

  -- 2) Non-member / non-admin rejected.
  if v_non_owner.uid is not null then
    perform set_config('request.jwt.claim.sub', v_non_owner.uid, true);
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', v_non_owner.uid, 'email', v_non_owner.email, 'role', 'authenticated')::text, true);

    v_blocked := false;
    begin
      perform public.pos_import_demo_products(jsonb_build_object(
        'organization_id', v_org_a,
        'idempotency_key', v_batch_key,
        'products', jsonb_build_array(jsonb_build_object(
          'sourceUrl', 'https://www.cad-dz.com/produits/plomberie/test-rbac-1/',
          'name', 'Produit RBAC refusé'
        ))
      ));
    exception when sqlstate '42501' then
      v_blocked := true;
    end;
    if not v_blocked then
      raise exception 'non_admin_demo_import_not_rejected';
    end if;
  end if;

  -- 3) Owner/Admin valid import of 2 items from allow-listed domains.
  perform set_config('request.jwt.claim.sub', v_owner_a.firebase_uid, true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_owner_a.firebase_uid, 'email', v_owner_a.email, 'role', 'authenticated')::text, true);

  v_import := public.pos_import_demo_products(jsonb_build_object(
    'organization_id', v_org_a,
    'idempotency_key', v_batch_key,
    'products', jsonb_build_array(
      jsonb_build_object(
        'sourceUrl', 'https://www.cad-dz.com/produits/plomberie/rollback-test-a/',
        'name', 'Tube Multicouche Test Rollback',
        'brand', 'CONFORT'
      ),
      jsonb_build_object(
        'sourceUrl', 'https://www.mbb-dz.com/#product-MK0221',
        'name', 'Kit Douchette MBB Rollback',
        'sourceId', 'MK0221',
        'imageUrl', 'https://www.mbb-dz.com/images/kit.jpg'
      )
    )
  ));

  if coalesce((v_import->>'created')::int, 0) <> 2
     or coalesce((v_import->>'stock_movements_created')::int, -1) <> 0
     or coalesce((v_import->>'public')::boolean, true) <> false
     or coalesce((v_import->>'active')::boolean, true) <> false then
    raise exception 'unexpected_demo_import_result: %', v_import;
  end if;

  -- 4) Idempotent replay & collision rejection.
  v_replay := public.pos_import_demo_products(jsonb_build_object(
    'organization_id', v_org_a,
    'idempotency_key', v_batch_key,
    'products', jsonb_build_array(
      jsonb_build_object(
        'sourceUrl', 'https://www.cad-dz.com/produits/plomberie/rollback-test-a/',
        'name', 'Tube Multicouche Test Rollback',
        'brand', 'CONFORT'
      ),
      jsonb_build_object(
        'sourceUrl', 'https://www.mbb-dz.com/#product-MK0221',
        'name', 'Kit Douchette MBB Rollback',
        'sourceId', 'MK0221',
        'imageUrl', 'https://www.mbb-dz.com/images/kit.jpg'
      )
    )
  ));
  if not coalesce((v_replay->>'replayed')::boolean, false) then
    raise exception 'demo_import_replay_not_flagged';
  end if;

  v_blocked := false;
  begin
    perform public.pos_import_demo_products(jsonb_build_object(
      'organization_id', v_org_a,
      'idempotency_key', v_batch_key,
      'products', jsonb_build_array(jsonb_build_object(
        'sourceUrl', 'https://www.cad-dz.com/produits/plomberie/rollback-conflict/',
        'name', 'Conflit payload'
      ))
    ));
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'demo_import_payload_collision_not_rejected';
  end if;

  -- 5) Disallowed domain rejected.
  v_blocked := false;
  begin
    perform public.pos_import_demo_products(jsonb_build_object(
      'organization_id', v_org_a,
      'idempotency_key', 'demo-import:' || gen_random_uuid()::text,
      'products', jsonb_build_array(jsonb_build_object(
        'sourceUrl', 'https://evil.example/produits/plomberie/x',
        'name', 'Source non autorisée'
      ))
    ));
  exception when sqlstate '22023' then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'disallowed_demo_source_not_rejected';
  end if;

  -- 5b) MBB homepage anchors must match their manufacturer reference.
  v_blocked := false;
  begin
    perform public.pos_import_demo_products(jsonb_build_object(
      'organization_id', v_org_a,
      'idempotency_key', 'demo-import:' || gen_random_uuid()::text,
      'products', jsonb_build_array(jsonb_build_object(
        'sourceUrl', 'https://www.mbb-dz.com/#product-MK0222',
        'sourceId', 'MK0221',
        'name', 'MBB anchor mismatch'
      ))
    ));
  exception when sqlstate '22023' then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'mismatched_mbb_source_id_not_rejected';
  end if;

  -- 6) Public storefront must not expose imported demo products.
  v_storefront := public.pos_get_public_storefront(v_slug);
  if exists (
    select 1
    from jsonb_array_elements(coalesce(v_storefront->'products', '[]'::jsonb)) item
    where item->>'sku' like 'DEMO-SCRAPE-%'
  ) then
    raise exception 'demo_product_exposed_in_public_storefront';
  end if;

  -- 7) Protect referenced demo product during batch cleanup, delete unreferenced one.
  select id into v_prod_unreferenced
  from public.products
  where organization_id = v_org_a
    and metadata->>'demo_batch_id' = v_batch_key
    and metadata->>'demo_source_url' = 'https://www.cad-dz.com/produits/plomberie/rollback-test-a/';

  select id into v_prod_referenced
  from public.products
  where organization_id = v_org_a
    and metadata->>'demo_batch_id' = v_batch_key
    and metadata->>'demo_source_url' = 'https://www.mbb-dz.com/#product-MK0221';

  select id into v_store_id
  from public.stores
  where organization_id = v_org_a and status = 'active' and deleted_at is null
  order by created_at
  limit 1;

  if v_store_id is null then
    raise exception 'Expected active store for demo import fixture';
  end if;

  insert into public.sales (
    organization_id, store_id, sale_number, status, channel, currency,
    subtotal_minor, total_minor, idempotency_key, created_by, finalized_at
  ) values (
    v_org_a, v_store_id, 'TEST-DEMO-FK-' || substr(gen_random_uuid()::text, 1, 8),
    'completed', 'pos', 'DZD', 1000, 1000,
    'test-demo-fk-' || gen_random_uuid()::text, v_owner_a.firebase_uid, now()
  ) returning id into v_sale_id;

  insert into public.sale_lines (
    organization_id, sale_id, product_id, name_snapshot, quantity, unit_price_minor, line_total_minor
  ) values (
    v_org_a, v_sale_id, v_prod_referenced, 'Kit Douchette MBB Rollback', 1, 1000, 1000
  );

  v_cleanup := public.pos_cleanup_demo_products(jsonb_build_object(
    'organization_id', v_org_a,
    'idempotency_key', v_cleanup_key,
    'batch_id', v_batch_key
  ));

  if coalesce((v_cleanup->>'deleted')::int, -1) <> 1 then
    raise exception 'unexpected_demo_cleanup_deleted_count: %', v_cleanup;
  end if;

  if coalesce((v_cleanup->>'protected')::int, -1) <> 1 then
    raise exception 'referenced_demo_product_was_not_protected: %', v_cleanup;
  end if;

  if exists (select 1 from public.products where id = v_prod_unreferenced) then
    raise exception 'unreferenced_demo_product_still_exists';
  end if;
  if not exists (select 1 from public.products where id = v_prod_referenced) then
    raise exception 'referenced_demo_product_was_deleted';
  end if;

  -- Cross-tenant isolation check when a second active org exists.
  select o.id into v_org_b
  from public.organizations o
  where o.id <> v_org_a and o.status = 'active' and o.deleted_at is null
  limit 1;

  if v_org_b is not null and not exists (
    select 1 from public.organization_members m
    where m.organization_id = v_org_b and m.firebase_uid = v_owner_a.firebase_uid and m.is_active = true
  ) then
    v_blocked := false;
    begin
      perform public.pos_cleanup_demo_products(jsonb_build_object(
        'organization_id', v_org_b,
        'idempotency_key', 'demo-cross-' || substr(gen_random_uuid()::text, 1, 16),
        'cleanup_all_imported', true
      ));
    exception when sqlstate '42501' then
      v_blocked := true;
    end;
    if not v_blocked then
      raise exception 'cross_tenant_demo_cleanup_not_rejected';
    end if;
  end if;
end
$$;

rollback;
