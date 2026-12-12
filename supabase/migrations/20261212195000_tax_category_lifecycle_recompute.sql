-- Recompute inherited VAT when a category rate or active state changes.
create or replace function private.on_category_tax_changed()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if new.tax_bps is distinct from old.tax_bps
     or new.deleted_at is distinct from old.deleted_at
     or new.organization_id is distinct from old.organization_id then
    perform private.recompute_org_product_tax(new.organization_id);
    if old.organization_id is distinct from new.organization_id then
      perform private.recompute_org_product_tax(old.organization_id);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists categories_recompute_product_tax on public.categories;
create trigger categories_recompute_product_tax
after update of tax_bps, deleted_at, organization_id on public.categories
for each row execute function private.on_category_tax_changed();
