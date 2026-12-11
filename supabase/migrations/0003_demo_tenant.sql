-- Tenant de démonstration isolé par UID Supabase Auth.
-- À appliquer uniquement au projet Supabase POS dédié, après 0001 et 0002.
-- Aucune organisation existante n'est convertie en démonstration.

alter table public.organizations
  add column if not exists is_demo boolean not null default false,
  add column if not exists demo_owner_uid text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'organizations_demo_owner_consistency'
      and conrelid = 'public.organizations'::regclass
  ) then
    alter table public.organizations
      add constraint organizations_demo_owner_consistency
      check (
        (is_demo = false and demo_owner_uid is null)
        or
        (is_demo = true and demo_owner_uid is not null and length(demo_owner_uid) between 1 and 128)
      );
  end if;
end;
$$;

create unique index if not exists organizations_one_demo_per_uid
  on public.organizations (demo_owner_uid)
  where is_demo = true;

create or replace function public.activate_demo_organization(
  p_auth_user_id text,
  p_display_name text default 'Utilisateur démo'
)
returns table (organization_id uuid, created boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_store_id uuid;
  v_warehouse_id uuid;
  v_product_id uuid;
  v_display_name text := left(btrim(coalesce(p_display_name, 'Utilisateur démo')), 120);
  v_product record;
begin
  if p_auth_user_id is null or length(p_auth_user_id) < 1 or length(p_auth_user_id) > 128 then
    raise exception 'invalid_firebase_uid' using errcode = '22023';
  end if;

  if v_display_name is null or length(v_display_name) = 0 then
    v_display_name := 'Utilisateur démo';
  end if;

  -- Sérialise les activations concurrentes pour un même compte.
  perform pg_advisory_xact_lock(hashtextextended('demo:' || p_auth_user_id, 0));

  select o.id into v_organization_id
  from public.organizations o
  where o.is_demo = true and o.demo_owner_uid = p_auth_user_id;

  if v_organization_id is not null then
    return query select v_organization_id, false;
    return;
  end if;

  insert into public.organizations (name, is_demo, demo_owner_uid)
  values ('Démonstration POS', true, p_auth_user_id)
  returning id into v_organization_id;

  insert into public.organization_members (
    organization_id, firebase_uid, display_name, role, is_active
  ) values (
    v_organization_id, p_auth_user_id, v_display_name, 'owner', true
  );

  insert into public.stores (
    organization_id, name, wilaya, commune, phone, timezone
  ) values (
    v_organization_id,
    'Boutique Démo',
    'Démo',
    'Démonstration',
    '0000000000',
    'Africa/Algiers'
  ) returning id into v_store_id;

  insert into public.warehouses (organization_id, store_id, name)
  values (v_organization_id, v_store_id, 'Dépôt Démo')
  returning id into v_warehouse_id;

  -- Catalogue synthétique minimal, basé exclusivement sur les colonnes du schéma 0001.
  for v_product in
    select * from (values
      ('DEMO-001', 'PROD-DEMO-001', 'Article démonstration A', 'Accessoires', 125000::bigint, 80000::bigint, 10::numeric),
      ('DEMO-002', 'PROD-DEMO-002', 'Article démonstration B', 'Consommables', 250000::bigint, 170000::bigint, 20::numeric),
      ('DEMO-003', 'PROD-DEMO-003', 'Article démonstration C', 'Équipement', 475000::bigint, 320000::bigint, 5::numeric)
    ) as demo(sku, barcode, name, category, unit_price_minor, cost_price_minor, quantity)
  loop
    insert into public.products (
      organization_id, sku, barcode, name, category,
      unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public
    ) values (
      v_organization_id, v_product.sku, v_product.barcode, v_product.name, v_product.category,
      v_product.unit_price_minor, v_product.cost_price_minor, 1900, true, false
    ) returning id into v_product_id;

    insert into public.stock_movements (
      organization_id, warehouse_id, product_id, delta, reason,
      reference_type, reference_id, actor_uid, idempotency_key
    ) values (
      v_organization_id, v_warehouse_id, v_product_id, v_product.quantity, 'adjustment',
      'demo_seed', v_product_id, p_auth_user_id,
      'demo-seed:' || v_product.sku
    );
  end loop;

  return query select v_organization_id, true;
end;
$$;

revoke all on function public.activate_demo_organization(text, text) from public;
revoke all on function public.activate_demo_organization(text, text) from anon, authenticated;
grant execute on function public.activate_demo_organization(text, text) to service_role;
