-- Public storefront read API. Exposes only explicitly public catalog fields.
create or replace function public.pos_list_public_storefronts()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'organization_id', o.id,
    'organization_name', o.name,
    'slug', o.slug,
    'currency', o.currency,
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'code', s.code
      ) order by s.name), '[]'::jsonb)
      from public.stores s
      where s.organization_id = o.id
        and s.status = 'active'
        and s.deleted_at is null
    )
  ) order by o.name), '[]'::jsonb)
  from public.organizations o
  where o.status = 'active'
    and o.deleted_at is null
    and exists (
      select 1 from public.stores s
      where s.organization_id = o.id
        and s.status = 'active'
        and s.deleted_at is null
    )
$$;

create or replace function public.pos_get_public_storefront(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'organization', jsonb_build_object(
      'id', o.id,
      'name', o.name,
      'slug', o.slug,
      'currency', o.currency,
      'country_code', o.country_code
    ),
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'code', s.code,
        'phone', s.phone,
        'email', s.email
      ) order by s.name), '[]'::jsonb)
      from public.stores s
      where s.organization_id = o.id
        and s.status = 'active'
        and s.deleted_at is null
    ),
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'sku', p.sku,
        'name', p.name,
        'description', p.description,
        'barcode', p.barcode,
        'category', p.category,
        'unit', p.unit,
        'unit_price_minor', p.unit_price_minor,
        'tax_bps', p.tax_bps,
        'metadata', jsonb_strip_nulls(jsonb_build_object(
          'image_url', p.metadata ->> 'image_url'
        ))
      ) order by p.name), '[]'::jsonb)
      from public.products p
      where p.organization_id = o.id
        and p.is_public = true
        and p.is_active = true
        and p.deleted_at is null
    )
  )
  from public.organizations o
  where lower(o.slug) = lower(trim(p_slug))
    and o.status = 'active'
    and o.deleted_at is null
    and exists (
      select 1 from public.stores s
      where s.organization_id = o.id
        and s.status = 'active'
        and s.deleted_at is null
    )
  limit 1
$$;

revoke all on function public.pos_list_public_storefronts() from public, anon, authenticated;
revoke all on function public.pos_get_public_storefront(text) from public, anon, authenticated;
grant execute on function public.pos_list_public_storefronts() to anon, authenticated;
grant execute on function public.pos_get_public_storefront(text) to anon, authenticated;
