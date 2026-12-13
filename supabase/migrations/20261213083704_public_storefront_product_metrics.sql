-- Enrich public storefront product catalog with non-PII aggregated availability,
-- active in-progress web order quantities, and finalized purchased quantities.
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
      'currency', o.currency, 'country_code', o.country_code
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
        'id', p.id,
        'sku', p.sku,
        'name', p.name,
        'description', p.description,
        'category', p.category,
        'unit', p.unit,
        'unit_price_minor', p.unit_price_minor,
        'tax_bps', p.tax_bps,
        'track_stock', p.track_stock,
        'allow_negative_stock', p.allow_negative_stock,
        'available_stock', coalesce((
          select sum(greatest(b.quantity_on_hand - b.quantity_reserved, 0))
          from public.stock_balances b
          join public.warehouses w
            on w.organization_id = b.organization_id and w.id = b.warehouse_id
          where b.organization_id = o.id
            and b.product_id = p.id
            and w.status = 'active'
        ), 0),
        'stock_by_store', coalesce((
          select jsonb_object_agg(sw.store_id::text, sw.store_qty)
          from (
            select
              w.store_id,
              sum(greatest(b.quantity_on_hand - b.quantity_reserved, 0)) as store_qty
            from public.stock_balances b
            join public.warehouses w
              on w.organization_id = b.organization_id and w.id = b.warehouse_id
            where b.organization_id = o.id
              and b.product_id = p.id
              and w.status = 'active'
              and w.store_id is not null
            group by w.store_id
          ) sw
        ), '{}'::jsonb),
        'active_order_qty', coalesce((
          select sum(wol.quantity)
          from public.web_order_lines wol
          join public.web_orders wo
            on wo.organization_id = wol.organization_id and wo.id = wol.order_id
          where wol.organization_id = o.id
            and wol.product_id = p.id
            and wo.status in ('placed', 'accepted', 'preparing', 'ready_for_dispatch')
            and coalesce(wo.delivery_status, 'not_scheduled') not in ('delivered', 'returned_to_store')
        ), 0),
        'purchased_qty', (
          coalesce((
            select sum(sl.quantity)
            from public.sale_lines sl
            join public.sales s
              on s.organization_id = sl.organization_id and s.id = sl.sale_id
            where sl.organization_id = o.id
              and sl.product_id = p.id
              and s.status = 'completed'
          ), 0)
          +
          coalesce((
            select sum(wol.quantity)
            from public.web_order_lines wol
            join public.web_orders wo
              on wo.organization_id = wol.organization_id and wo.id = wol.order_id
            where wol.organization_id = o.id
              and wol.product_id = p.id
              and wo.status not in ('cancelled', 'rejected')
              and (wo.status in ('completed', 'delivered') or wo.delivery_status = 'delivered')
          ), 0)
        ),
        'metadata', jsonb_strip_nulls(jsonb_build_object('image_url', p.metadata->>'image_url'))
      ) order by p.name), '[]'::jsonb)
      from public.products p
      where p.organization_id = o.id
        and p.is_public = true
        and p.is_active = true
        and p.is_demo = false
        and p.deleted_at is null
    )
  )
  from public.organizations o
  where lower(o.slug) = lower(trim(p_slug))
    and o.status = 'active'
    and o.deleted_at is null
    and o.public_storefront_enabled = true
    and exists (
      select 1 from public.stores s
      where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
    )
    and exists (
      select 1 from public.products p
      where p.organization_id = o.id and p.is_public = true and p.is_active = true
        and p.is_demo = false and p.deleted_at is null
    )
    and exists (
      select 1 from public.delivery_zones z
      where z.organization_id = o.id and z.is_active = true and z.country_code = o.country_code
    )
  limit 1
$$;

revoke all on function public.pos_get_public_storefront(text) from public, anon, authenticated;
grant execute on function public.pos_get_public_storefront(text) to anon, authenticated;
