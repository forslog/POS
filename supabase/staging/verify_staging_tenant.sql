-- Vérifications post-provisioning du tenant de recette E2E (à exécuter après provision_staging_tenant.sql).
-- Échoue (exception) si un prérequis du runbook E2E n'est pas satisfait.

do $$
declare
  v_org record;
  v_owner uuid := nullif(current_setting('app.staging_owner_uuid', true), '')::uuid;
  v_member_count int;
  v_infra_count int;
begin
  select * into v_org from public.organizations where name = 'RECETTE E2E STAGING' limit 1;
  if v_org.id is null then
    raise exception 'staging_org_missing: exécuter d''abord provision_staging_tenant.sql' using errcode = 'P0002';
  end if;
  if v_org.status <> 'active' or v_org.deleted_at is not null then
    raise exception 'staging_org_not_active' using errcode = '23514';
  end if;
  if v_org.public_storefront_enabled is not true or v_org.demo_checkout_enabled is not true then
    raise exception 'staging_flags_disabled: storefront public et demo checkout doivent être actifs' using errcode = '23514';
  end if;

  select count(*) into v_infra_count
  from public.stores s
  join public.warehouses w on w.organization_id = s.organization_id and w.store_id = s.id and w.status = 'active'
  where s.organization_id = v_org.id and s.status = 'active' and s.code = 'RECETTE-STORE-01';
  if v_infra_count < 1 then
    raise exception 'staging_store_warehouse_missing' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.delivery_zones
    where organization_id = v_org.id and name = 'Zone de livraison — recette E2E' and is_active
  ) then
    raise exception 'staging_delivery_zone_missing' using errcode = '23514';
  end if;

  select count(*) into v_member_count
  from public.organization_members
  where organization_id = v_org.id
    and role = 'owner' and status = 'active' and is_active
    and (v_owner is null or firebase_uid = v_owner::text);
  if v_member_count < 1 then
    raise exception 'staging_owner_membership_missing' using errcode = '23514';
  end if;

  raise notice 'staging_tenant_verified organization_id=% slug=%', v_org.id, v_org.slug;
end
$$;
