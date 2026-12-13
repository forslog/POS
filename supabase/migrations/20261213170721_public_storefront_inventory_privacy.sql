-- Public storefront privacy boundary.
-- Expose availability booleans only; exact inventory, order throughput and sales volumes stay private.
create or replace function public.pos_get_public_storefront(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'organization', jsonb_build_object(
      'id', o.id, 'name', o.name, 'slug', o.slug,
      'currency', o.currency, 'country_code', o.country_code,
      'demo_checkout_enabled', o.demo_checkout_enabled
    ),
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name), '[]'::jsonb)
      from public.stores s
      where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
    ),
    'delivery_zones', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', z.id, 'name', z.name, 'country_code', z.country_code,
        'regions', z.regions, 'price_minor', z.price_minor
      ) order by z.name), '[]'::jsonb)
      from public.delivery_zones z
      where z.organization_id = o.id and z.is_active = true and z.country_code = o.country_code
    ),
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'sku', p.sku, 'name', p.name, 'description', p.description,
        'category', p.category, 'unit', p.unit, 'unit_price_minor', p.unit_price_minor,
        'tax_bps', p.tax_bps, 'is_demo', p.is_demo,
        'demo_population_batch_id', case when p.is_demo then p.demo_population_batch_id else null end,
        'is_available', case
          when not p.track_stock or p.allow_negative_stock then true
          else exists (
            select 1 from public.stock_balances b
            join public.warehouses w on w.organization_id = b.organization_id and w.id = b.warehouse_id
            where b.organization_id = o.id and b.product_id = p.id
              and w.status = 'active' and b.quantity_on_hand > b.quantity_reserved
          )
        end,
        'availability_by_store', coalesce((
          select jsonb_object_agg(
            s.id::text,
            case
              when not p.track_stock or p.allow_negative_stock then true
              else exists (
                select 1 from public.stock_balances b
                join public.warehouses w on w.organization_id = b.organization_id and w.id = b.warehouse_id
                where b.organization_id = o.id and b.product_id = p.id
                  and w.store_id = s.id and w.status = 'active'
                  and b.quantity_on_hand > b.quantity_reserved
              )
            end
          )
          from public.stores s
          where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
        ), '{}'::jsonb),
        'metadata', jsonb_strip_nulls(jsonb_build_object('image_url', p.metadata->>'image_url'))
      ) order by p.name), '[]'::jsonb)
      from public.products p
      where p.organization_id = o.id and p.is_public = true and p.is_active = true
        and (p.is_demo = false or p.metadata ? 'demo_population_batch_id')
        and p.deleted_at is null
    )
  )
  from public.organizations o
  where lower(o.slug) = lower(trim(p_slug))
    and o.status = 'active' and o.deleted_at is null
    and o.public_storefront_enabled = true
    and exists (
      select 1 from public.stores s
      where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
    )
  limit 1
$$;

revoke all on function public.pos_get_public_storefront(text) from public, anon, authenticated;
grant execute on function public.pos_get_public_storefront(text) to anon, authenticated;
