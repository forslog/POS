-- Keep inherited product versions aligned with tax propagation.
-- Also recalculate when a category is soft-deleted or restored.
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
         where c.organization_id = p.organization_id
           and c.id = p.category_id
           and c.deleted_at is null),
        (select o.default_tax_bps from public.organizations o
         where o.id = p.organization_id),
        1900
      ),
      version = p.version + 1,
      updated_at = now()
  where p.organization_id = p_org
    and p.tax_bps_override is null
    and p.tax_bps is distinct from coalesce(
      (select c.tax_bps from public.categories c
       where c.organization_id = p.organization_id
         and c.id = p.category_id
         and c.deleted_at is null),
      (select o.default_tax_bps from public.organizations o
       where o.id = p.organization_id),
      1900
    );
  perform set_config('app.tax_propagation', 'off', true);
exception when others then
  perform set_config('app.tax_propagation', 'off', true);
  raise;
end;
$$;

create or replace function private.on_category_tax_changed()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if new.tax_bps is distinct from old.tax_bps
     or new.deleted_at is distinct from old.deleted_at then
    perform private.recompute_org_product_tax(new.organization_id);
  end if;
  return new;
end;
$$;

drop trigger if exists categories_recompute_product_tax on public.categories;
create trigger categories_recompute_product_tax
after update of tax_bps, deleted_at on public.categories
for each row execute function private.on_category_tax_changed();
