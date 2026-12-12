-- Keep the effective VAT cache and product version in sync when inherited rates change.
create or replace function private.recompute_org_product_tax(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  perform set_config('app.tax_propagation', 'on', true);
  update public.products p
  set tax_bps = coalesce(
        p.tax_bps_override,
        (select c.tax_bps from public.categories c
         where c.organization_id = p.organization_id and c.id = p.category_id and c.deleted_at is null),
        (select o.default_tax_bps from public.organizations o where o.id = p.organization_id),
        1900
      ),
      version = p.version + 1,
      updated_at = now()
  where p.organization_id = p_org
    and p.tax_bps_override is null
    and p.tax_bps is distinct from coalesce(
      p.tax_bps_override,
      (select c.tax_bps from public.categories c
       where c.organization_id = p.organization_id and c.id = p.category_id and c.deleted_at is null),
      (select o.default_tax_bps from public.organizations o where o.id = p.organization_id),
      1900
    );
  perform set_config('app.tax_propagation', 'off', true);
end;
$$;
