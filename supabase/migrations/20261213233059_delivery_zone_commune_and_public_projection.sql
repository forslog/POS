-- Persist commune-wide and all-commune zones consistently in checkout and public catalog.
CREATE OR REPLACE FUNCTION public.pos_upsert_delivery_zone(p_organization_id uuid, p_zone jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org public.organizations%rowtype;
  v_zone_id uuid := nullif(p_zone->>'zone_id','')::uuid;
  v_wilaya text := btrim(coalesce(p_zone->>'wilaya',''));
  v_commune text := nullif(btrim(coalesce(p_zone->>'commune','')),'');
  v_delay text := btrim(coalesce(p_zone->>'estimated_delay_label',''));
  v_fee bigint;
  v_free bigint;
  v_min bigint;
  v_active boolean;
  v_regions text[];
  v_before jsonb;
  v_after jsonb;
begin
  if v_uid is null then
    raise exception using errcode='28000', message='authentication_required';
  end if;
  if not (
    private.is_system_owner()
    or private.has_org_role(p_organization_id, array['owner','admin','manager']::text[])
  ) then
    raise exception using errcode='42501', message='delivery_zone_forbidden';
  end if;
  if jsonb_typeof(p_zone) is distinct from 'object'
     or exists (
       select 1 from jsonb_object_keys(p_zone) supplied(key)
       where supplied.key not in ('zone_id','wilaya','commune','fee_minor','free_threshold_minor','min_order_minor','estimated_delay_label','is_active')
     ) then
    raise exception using errcode='22023', message='delivery_zone_payload_invalid';
  end if;
  if v_wilaya = '' or char_length(v_wilaya)>80 or (v_commune is not null and char_length(v_commune)>100)
     or v_delay='' or char_length(v_delay)>80 then
    raise exception using errcode='22023', message='delivery_zone_text_invalid';
  end if;
  if jsonb_typeof(p_zone->'fee_minor') is distinct from 'number'
     or (p_zone->>'fee_minor') !~ '^[0-9]{1,12}$' then
    raise exception using errcode='22023', message='delivery_zone_fee_invalid';
  end if;
  v_fee := (p_zone->>'fee_minor')::bigint;
  if p_zone ? 'free_threshold_minor' and p_zone->'free_threshold_minor' <> 'null'::jsonb then
    if jsonb_typeof(p_zone->'free_threshold_minor') is distinct from 'number'
       or (p_zone->>'free_threshold_minor') !~ '^[0-9]{1,12}$' then
      raise exception using errcode='22023', message='delivery_zone_free_threshold_invalid';
    end if;
    v_free := (p_zone->>'free_threshold_minor')::bigint;
  end if;
  if jsonb_typeof(p_zone->'min_order_minor') is distinct from 'number'
     or (p_zone->>'min_order_minor') !~ '^[0-9]{1,12}$' then
    raise exception using errcode='22023', message='delivery_zone_min_order_invalid';
  end if;
  v_min := (p_zone->>'min_order_minor')::bigint;
  if jsonb_typeof(p_zone->'is_active') is distinct from 'boolean' then
    raise exception using errcode='22023', message='delivery_zone_active_invalid';
  end if;
  v_active := (p_zone->>'is_active')::boolean;
  v_regions := case when v_commune is null then array[v_wilaya] else array[v_wilaya, v_commune] end;

  select * into v_org from public.organizations
  where id=p_organization_id and status='active' and deleted_at is null
  for update;
  if not found then
    raise exception using errcode='P0002', message='organization_not_found_or_inactive';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':delivery-zone:' || lower(v_wilaya) || ':' || coalesce(lower(v_commune),'*'), 41));

  if exists (
    select 1 from public.delivery_zones z
    where z.organization_id=p_organization_id
      and z.country_code=v_org.country_code
      and lower(z.regions[1])=lower(v_wilaya)
      and coalesce(lower(z.regions[2]),'')=coalesce(lower(v_commune),'')
      and z.is_active=true
      and (v_zone_id is null or z.id<>v_zone_id)
      and v_active=true
  ) then
    raise exception using errcode='23505', message='delivery_zone_already_exists';
  end if;

  if v_zone_id is not null then
    select to_jsonb(z) into v_before
    from public.delivery_zones z
    where z.organization_id=p_organization_id and z.id=v_zone_id
    for update;
    if v_before is null then
      raise exception using errcode='P0002', message='delivery_zone_not_found';
    end if;
    update public.delivery_zones z
    set name=v_wilaya || ' — ' || coalesce(v_commune,'Toutes communes'),
        country_code=v_org.country_code,
        regions=v_regions,
        price_minor=v_fee,
        free_threshold_minor=v_free,
        min_order_minor=v_min,
        estimated_delay_label=v_delay,
        is_active=v_active,
        updated_at=now()
    where z.organization_id=p_organization_id and z.id=v_zone_id
    returning to_jsonb(z) into v_after;
  else
    insert into public.delivery_zones(
      organization_id,name,country_code,regions,price_minor,
      free_threshold_minor,min_order_minor,estimated_delay_label,is_active
    ) values (
      p_organization_id,v_wilaya || ' — ' || coalesce(v_commune,'Toutes communes'),v_org.country_code,v_regions,
      v_fee,v_free,v_min,v_delay,v_active
    ) returning to_jsonb(delivery_zones) into v_after;
    v_zone_id := (v_after->>'id')::uuid;
  end if;

  insert into public.audit_logs(
    organization_id,actor_uid,action,entity_type,entity_id,before_data,after_data
  ) values (
    p_organization_id,v_uid,'delivery_zone.upserted','delivery_zone',v_zone_id,v_before,v_after
  );

  return v_after;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pos_get_public_storefront(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'organization', jsonb_build_object(
      'id', o.id,
      'name', o.name,
      'slug', o.slug,
      'currency', o.currency,
      'country_code', o.country_code,
      'demo_checkout_enabled', o.demo_checkout_enabled,
      'shop_brand', jsonb_strip_nulls(jsonb_build_object(
        'shop_name', nullif(o.settings->'shop_brand'->>'shopName',''),
        'tagline', nullif(o.settings->'shop_brand'->>'tagline',''),
        'logo_url', nullif(o.settings->'shop_brand'->>'logoUrl',''),
        'wilaya', nullif(o.settings->'shop_brand'->>'wilaya',''),
        'commune', nullif(o.settings->'shop_brand'->>'commune',''),
        'address', nullif(o.settings->'shop_brand'->>'address',''),
        'phone', nullif(o.settings->'shop_brand'->>'phone',''),
        'email', nullif(o.settings->'shop_brand'->>'email','')
      ))
    ),
    'stores', (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name), '[]'::jsonb)
      from public.stores s
      where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null
    ),
    'delivery_zones', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', z.id, 'name', z.name, 'country_code', z.country_code,
        'regions', z.regions, 'price_minor', z.price_minor,
        'free_threshold_minor', z.free_threshold_minor,
        'min_order_minor', z.min_order_minor,
        'estimated_delay_label', z.estimated_delay_label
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
$function$
;
