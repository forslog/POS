-- Optional, explicit demo workspace data. No sample records are inserted automatically.
-- Only a verified Owner/Admin can request this operation through the seed-demo-data Edge Function.

create or replace function public.seed_demo_catalog(
  p_actor_uid text,
  p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_store_id uuid;
  v_warehouse_id uuid;
  v_register_id uuid;
  v_category_fittings uuid;
  v_category_faucets uuid;
  v_category_drainage uuid;
  v_products_inserted integer := 0;
  v_stock_movements_inserted integer := 0;
  v_existing_count integer := 0;
begin
  if p_actor_uid is null or length(trim(p_actor_uid)) = 0 or p_organization_id is null then
    raise exception 'invalid_seed_request' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_organization_id
      and m.firebase_uid = p_actor_uid
      and m.is_active = true
      and m.status = 'active'
      and m.role in ('owner', 'admin')
  ) then
    raise exception 'seed_permission_denied' using errcode = '42501';
  end if;

  select count(*) into v_existing_count
  from public.products
  where organization_id = p_organization_id
    and sku like 'DEMO-%'
    and deleted_at is null;

  if v_existing_count > 0 then
    raise exception 'demo_catalog_already_seeded' using errcode = '23505';
  end if;

  insert into public.stores (organization_id, code, name, address, status)
  values (
    p_organization_id,
    'DEMO-STORE-01',
    'Magasin de démonstration',
    jsonb_build_object(
      'country_code', 'DZ',
      'wilaya', 'Oran',
      'commune', 'Aïn El Turk',
      'click_and_collect_enabled', true,
      'demo', true
    ),
    'active'
  )
  on conflict (organization_id, code) do update
    set name = excluded.name
  returning id into v_store_id;

  insert into public.warehouses (organization_id, store_id, code, name, address, is_default, status)
  values (
    p_organization_id,
    v_store_id,
    'DEMO-WH-01',
    'Dépôt de démonstration',
    jsonb_build_object('demo', true),
    true,
    'active'
  )
  on conflict (organization_id, code) do update
    set store_id = excluded.store_id, name = excluded.name
  returning id into v_warehouse_id;

  insert into public.registers (organization_id, store_id, code, name, status, settings)
  values (
    p_organization_id,
    v_store_id,
    'DEMO-POS-01',
    'Caisse de démonstration',
    'active',
    jsonb_build_object('demo', true)
  )
  on conflict (organization_id, code) do update
    set store_id = excluded.store_id, name = excluded.name
  returning id into v_register_id;

  insert into public.categories (organization_id, name, slug, description, sort_order)
  values (p_organization_id, 'Robinetterie', 'demo-robinetterie', 'Catégorie exemple, non commerciale.', 10)
  on conflict (organization_id, slug) do nothing;
  select id into v_category_faucets from public.categories
  where organization_id = p_organization_id and slug = 'demo-robinetterie';

  insert into public.categories (organization_id, name, slug, description, sort_order)
  values (p_organization_id, 'Raccords', 'demo-raccords', 'Catégorie exemple, non commerciale.', 20)
  on conflict (organization_id, slug) do nothing;
  select id into v_category_fittings from public.categories
  where organization_id = p_organization_id and slug = 'demo-raccords';

  insert into public.categories (organization_id, name, slug, description, sort_order)
  values (p_organization_id, 'Évacuation', 'demo-evacuation', 'Catégorie exemple, non commerciale.', 30)
  on conflict (organization_id, slug) do nothing;
  select id into v_category_drainage from public.categories
  where organization_id = p_organization_id and slug = 'demo-evacuation';

  insert into public.products (
    organization_id, category_id, sku, name, description, product_type, unit,
    track_stock, allow_negative_stock, is_active, metadata, barcode, category,
    unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public
  )
  values
    (
      p_organization_id, v_category_faucets, 'DEMO-ROB-001',
      'Mitigeur lavabo — exemple',
      'Article fictif de démonstration. Ne pas utiliser pour une commande réelle.',
      'standard', 'pièce', true, false, true,
      jsonb_build_object('demo', true, 'name_ar', 'خلاط مغسلة تجريبي'),
      null, 'Robinetterie', 1250000, 820000, 1900, false, true
    ),
    (
      p_organization_id, v_category_fittings, 'DEMO-RAC-001',
      'Kit raccords laiton — exemple',
      'Article fictif de démonstration. Ne pas utiliser pour une commande réelle.',
      'standard', 'lot', true, false, true,
      jsonb_build_object('demo', true, 'name_ar', 'طقم وصلات نحاسية تجريبي'),
      null, 'Raccords', 480000, 310000, 1900, false, true
    ),
    (
      p_organization_id, v_category_drainage, 'DEMO-EVA-001',
      'Siphon inox — exemple',
      'Article fictif de démonstration. Ne pas utiliser pour une commande réelle.',
      'standard', 'pièce', true, false, true,
      jsonb_build_object('demo', true, 'name_ar', 'سيفون من الفولاذ التجريبي'),
      null, 'Évacuation', 225000, 145000, 1900, false, true
    )
  on conflict (organization_id, sku) do nothing;

  get diagnostics v_products_inserted = row_count;

  insert into public.stock_movements (
    organization_id, warehouse_id, product_id, movement_type, quantity_delta,
    unit_cost_minor, currency, source_type, idempotency_key, actor_uid, occurred_at
  )
  select
    p_organization_id,
    v_warehouse_id,
    p.id,
    'adjustment',
    10,
    p.cost_price_minor,
    'DZD',
    'demo_seed',
    'demo-seed:' || p.sku,
    p_actor_uid,
    now()
  from public.products p
  where p.organization_id = p_organization_id
    and p.sku in ('DEMO-ROB-001', 'DEMO-RAC-001', 'DEMO-EVA-001')
    and not exists (
      select 1 from public.stock_movements sm
      where sm.organization_id = p_organization_id
        and sm.idempotency_key = 'demo-seed:' || p.sku
    );
  get diagnostics v_stock_movements_inserted = row_count;

  insert into public.delivery_zones (organization_id, name, country_code, regions, price_minor, is_active)
  select p_organization_id, 'Zone de livraison — exemple', 'DZ', array['Oran', 'Aïn El Turk'], 30000, true
  where not exists (
    select 1 from public.delivery_zones
    where organization_id = p_organization_id and name = 'Zone de livraison — exemple'
  );

  return jsonb_build_object(
    'organization_id', p_organization_id,
    'store_id', v_store_id,
    'warehouse_id', v_warehouse_id,
    'register_id', v_register_id,
    'products_created', v_products_inserted,
    'stock_movements_created', v_stock_movements_inserted,
    'demo', true
  );
end;
$$;

revoke all on function public.seed_demo_catalog(text, uuid) from public;
revoke all on function public.seed_demo_catalog(text, uuid) from anon;
revoke all on function public.seed_demo_catalog(text, uuid) from authenticated;
grant execute on function public.seed_demo_catalog(text, uuid) to service_role;
