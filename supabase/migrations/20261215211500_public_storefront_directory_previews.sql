-- Public directory preview images are limited to products already explicitly published.
-- No stock quantities, unpublished products, demo products, or tenant-private fields are exposed.
create or replace function public.pos_list_public_storefronts()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'organization_id', o.id,
    'organization_name', o.name,
    'slug', o.slug,
    'currency', o.currency,
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name), '[]'::jsonb)
      from public.stores s
      where s.organization_id = o.id
        and s.status = 'active'
        and s.deleted_at is null
    ),
    'preview_images', (
      select coalesce(jsonb_agg(preview.image_url order by preview.product_name), '[]'::jsonb)
      from (
        select p.name as product_name, nullif(trim(p.metadata->>'image_url'), '') as image_url
        from public.products p
        where p.organization_id = o.id
          and p.is_public = true
          and p.is_active = true
          and p.is_demo = false
          and p.deleted_at is null
          and nullif(trim(p.metadata->>'image_url'), '') is not null
        order by p.name
        limit 5
      ) preview
    )
  ) order by o.name), '[]'::jsonb)
  from public.organizations o
  where o.status = 'active'
    and o.deleted_at is null
    and o.public_storefront_enabled = true
    and exists (
      select 1
      from public.stores s
      where s.organization_id = o.id
        and s.status = 'active'
        and s.deleted_at is null
    )
$function$;
