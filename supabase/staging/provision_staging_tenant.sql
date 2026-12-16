-- Provisioning d'un tenant de recette isolé pour les recettes E2E navigateur (Populate / storefront / demo checkout).
--
-- PRÉREQUIS (voir docs/POPULATE_STAGING_E2E_RUNBOOK.md) :
--   * À exécuter UNIQUEMENT sur un projet Supabase de staging (jamais sur le projet de production).
--   * Rôle : postgres (le script inscrit des lignes marquées staging ; il n'expose rien de nouveau au public).
--   * Deux comptes Auth créés au préalable dans le projet de staging :
--       1. un compte Owner de recette  (UUID passé via app.staging_owner_uuid)
--       2. un compte client de recette (e-mail passé au harnais E2E ; il est créé/confirmé par le magic link E2E)
--
-- USAGE :
--   psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 \
--     -c "set app.staging_owner_uuid = '<UUID_AUTH_OWNER_RECETTE>';" \
--     -f supabase/staging/provision_staging_tenant.sql
--
-- Le script est idempotent : le relancer réutilise l'organisation de recette existante.

begin;

do $outer$
declare
  v_owner uuid;
  v_owner_email text;
  v_org_id uuid;
  v_org_name constant text := 'RECETTE E2E STAGING';
  v_store_id uuid;
  v_warehouse_id uuid;
  v_register_id uuid;
  v_zone_id uuid;
begin
  -- 1. Résolution du compte Owner de recette.
  v_owner := nullif(current_setting('app.staging_owner_uuid', true), '')::uuid;
  if v_owner is null then
    raise exception 'staging_owner_uuid_required: fournir set app.staging_owner_uuid = ''<uuid>'' avant exécution'
      using errcode = '22023';
  end if;

  select u.id, u.email into v_owner, v_owner_email
  from auth.users u
  where u.id = v_owner and u.email_confirmed_at is not null and u.deleted_at is null;
  if v_owner is null then
    raise exception 'staging_owner_not_found: le compte Auth (confirmé) est introuvable dans CE projet de staging'
      using errcode = '28000';
  end if;

  -- 2. Organisation de recette (idempotente, marquée staging).
  select o.id into v_org_id from public.organizations o where o.name = v_org_name limit 1;
  if v_org_id is null then
    insert into public.organizations(name, slug, owner_uid, status, public_storefront_enabled, demo_checkout_enabled)
    values (
      v_org_name,
      'recette-e2e-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10),
      v_owner::text,
      'active',
      true,
      true
    )
    returning id into v_org_id;

    insert into public.roles(organization_id, role_key, name, is_system)
    values
      (v_org_id, 'owner',   'Owner',   true),
      (v_org_id, 'admin',   'Admin',   true),
      (v_org_id, 'manager', 'Manager', true),
      (v_org_id, 'cashier', 'Cashier', true),
      (v_org_id, 'courier', 'Courier', true);

    insert into public.role_permissions(organization_id, role_id, permission_key, allowed)
    select v_org_id, r.id, p.permission_key, true
    from public.roles r cross join public.permissions p
    where r.organization_id = v_org_id and r.role_key = 'owner';

    insert into public.role_permissions(organization_id, role_id, permission_key, allowed)
    select v_org_id, r.id, p.permission_key, true
    from public.roles r
    join public.permissions p on
      (r.role_key = 'admin' and p.permission_key not in ('organization.manage','exports.manage'))
      or (r.role_key = 'manager' and p.permission_key in
        ('products.read','products.create','products.update','products.update_price','stock.read','stock.adjust','stock.transfer','purchases.manage','customers.read','customers.manage','sales.read','sales.create','sales.refund','payments.create','cash.manage','discount.apply','reports.read','orders.manage','media.manage'))
      or (r.role_key = 'cashier' and p.permission_key in
        ('products.read','stock.read','customers.read','sales.read','sales.create','payments.create','discount.apply'))
      or (r.role_key = 'courier' and p.permission_key in ('orders.manage'))
    where r.organization_id = v_org_id and r.role_key <> 'owner';

    insert into public.organization_members(organization_id, firebase_uid, email, display_name, role, status, joined_at, is_active)
    values (v_org_id, v_owner::text, v_owner_email, coalesce(v_owner_email, 'Recette Owner'), 'owner', 'active', now(), true);

    insert into public.subscriptions(organization_id, plan_code, status)
    values (v_org_id, 'free', 'active');

    insert into public.audit_logs(organization_id, actor_uid, action, entity_type, entity_id, after_data)
    values (
      v_org_id, v_owner::text, 'organization.created', 'organization', v_org_id,
      jsonb_build_object('name', v_org_name, 'provisioned_by', 'staging_e2e_provisioning', 'demo_checkout_enabled', true)
    );
  end if;

  -- 3. Magasin, dépôt, caisse et zone de livraison de recette (codes dédiés, marqués demo).
  insert into public.stores (organization_id, code, name, address, status)
  values (
    v_org_id,
    'RECETTE-STORE-01',
    'Magasin de recette E2E',
    jsonb_build_object(
      'country_code', 'DZ',
      'wilaya', 'Oran',
      'commune', 'Aïn El Turk',
      'click_and_collect_enabled', true,
      'staging', true
    ),
    'active'
  )
  on conflict (organization_id, code) do update set name = excluded.name
  returning id into v_store_id;

  insert into public.warehouses (organization_id, store_id, code, name, address, is_default, status)
  values (
    v_org_id,
    v_store_id,
    'RECETTE-WH-01',
    'Dépôt de recette E2E',
    jsonb_build_object('staging', true),
    true,
    'active'
  )
  on conflict (organization_id, code) do update
    set store_id = excluded.store_id, name = excluded.name
  returning id into v_warehouse_id;

  insert into public.registers (organization_id, store_id, code, name, status, settings)
  values (
    v_org_id,
    v_store_id,
    'RECETTE-POS-01',
    'Caisse de recette E2E',
    'active',
    jsonb_build_object('staging', true)
  )
  on conflict (organization_id, code) do update set name = excluded.name
  returning id into v_register_id;

  select z.id into v_zone_id
  from public.delivery_zones z
  where z.organization_id = v_org_id and z.name = 'Zone de livraison — recette E2E'
  limit 1;
  if v_zone_id is null then
    insert into public.delivery_zones (organization_id, name, country_code, regions, price_minor, is_active)
    values (v_org_id, 'Zone de livraison — recette E2E', 'DZ', array['Oran', 'Aïn El Turk'], 30000, true)
    returning id into v_zone_id;
  end if;

  -- 4. Garde-fous : les drapeaux de recette doivent rester actifs sur ce tenant.
  update public.organizations
     set public_storefront_enabled = true,
         demo_checkout_enabled = true,
         updated_at = now()
   where id = v_org_id
     and (public_storefront_enabled is distinct from true or demo_checkout_enabled is distinct from true);

  raise notice 'staging_tenant_ready organization_id=% store_id=% warehouse_id=% register_id=% zone_id=% owner=%',
    v_org_id, v_store_id, v_warehouse_id, v_register_id, v_zone_id, v_owner_email;
end
$outer$;

commit;
