-- Allow unique product references extracted from the public MBB one-page catalogue.
-- Preserve all existing authentication, organization, idempotency and demo isolation checks.
CREATE OR REPLACE FUNCTION private.pos_import_demo_products_internal(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_products jsonb := p_request->'products';
  v_member public.organization_members%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_hash text;
  v_item jsonb;
  v_source_url text;
  v_name text;
  v_sku text;
  v_tax_bps integer;
  v_created integer := 0;
  v_skipped integer := 0;
  v_seen text[] := array[]::text[];
  v_product_id uuid;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if v_org is null or v_key is null or length(v_key) < 12 or length(v_key) > 200
     or v_products is null or jsonb_typeof(v_products) is distinct from 'array'
     or jsonb_array_length(v_products) < 1 or jsonb_array_length(v_products) > 50 then
    raise exception 'invalid_demo_import_request' using errcode = '22023';
  end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = v_org
    and m.firebase_uid = v_uid
    and m.is_active = true
    and m.status = 'active'
  for share;

  if not found or v_member.role not in ('owner','admin') then
    raise exception 'demo_import_permission_denied' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.organizations o
    where o.id = v_org and o.status = 'active' and o.deleted_at is null
  ) then
    raise exception 'organization_not_active' using errcode = '42501';
  end if;

  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':demo-import:' || v_key, 2));

  select * into v_existing
  from public.mutation_receipts
  where organization_id = v_org and idempotency_key = v_key
  for update;

  if found then
    if v_existing.payload_hash <> v_hash then
      raise exception 'idempotency_key_payload_conflict' using errcode = '23505';
    end if;
    return v_existing.result || jsonb_build_object('replayed', true);
  end if;

  select coalesce(o.default_tax_bps, 1900) into v_tax_bps
  from public.organizations o where o.id = v_org;

  for v_item in select value from jsonb_array_elements(v_products)
  loop
    v_source_url := trim(coalesce(v_item->>'sourceUrl',''));
    v_name := trim(coalesce(v_item->>'name',''));

    if v_name = '' or length(v_name) > 240
       or not (
         v_source_url ~ '^https://(www\.)?cad-dz\.com/produits/plomberie/[^[:space:]]*$'
         or v_source_url ~ '^https://(www\.)?energical\.com/fr/produit/[^[:space:]]*$'
         or v_source_url ~ '^https://(www\.)?mbb-dz\.com/[0-9]{4}/[0-9]{2}/[^[:space:]]*\.html
       ) then
      raise exception 'invalid_demo_product_source_or_name' using errcode = '22023';
    end if;

    if v_source_url = any(v_seen) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_seen := array_append(v_seen, v_source_url);

    v_sku := 'DEMO-SCRAPE-' || upper(substr(md5(v_source_url), 1, 12));

    select p.id into v_product_id
    from public.products p
    where p.organization_id = v_org and p.sku = v_sku;

    if found then
      if exists (
        select 1 from public.products p
        where p.organization_id = v_org and p.id = v_product_id
          and p.is_demo = true and p.metadata->>'demo_source_url' = v_source_url
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      raise exception 'demo_import_sku_collision' using errcode = '23505';
    end if;

    insert into public.products (
      organization_id, sku, name, description, product_type, unit,
      track_stock, allow_negative_stock, is_active, metadata, barcode, category,
      unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public, is_demo
    ) values (
      v_org,
      v_sku,
      v_name,
      nullif(left(trim(coalesce(v_item->>'description','')), 4000), ''),
      'standard',
      coalesce(nullif(left(trim(coalesce(v_item->>'unit','')), 40), ''), 'pièce'),
      false,
      false,
      false,
      jsonb_strip_nulls(jsonb_build_object(
        'demo', true,
        'demo_source', case
          when v_source_url ~ '^https://(www\.)?cad-dz\.com/' then 'CAD Algérie'
          when v_source_url ~ '^https://(www\.)?energical\.com/' then 'Energical'
          else 'MBB Algérie' end,
        'demo_source_url', v_source_url,
        'demo_source_id', nullif(left(trim(coalesce(v_item->>'sourceId','')), 160), ''),
        'demo_brand', nullif(left(trim(coalesce(v_item->>'brand','')), 120), ''),
        'demo_manufacturer_reference', nullif(left(trim(coalesce(v_item->>'manufacturerReference','')), 120), ''),
        'demo_barcode_candidate', nullif(left(trim(coalesce(v_item->>'barcode','')), 32), ''),
        'demo_source_price', case when coalesce(v_item->>'sourcePrice','') ~ '^[0-9]+(\.[0-9]{1,4})?$'
          then to_jsonb((v_item->>'sourcePrice')::numeric) else null end,
        'demo_source_currency', nullif(upper(left(trim(coalesce(v_item->>'sourceCurrency','')), 3)), ''),
        'demo_source_image_url', case
          when coalesce(v_item->>'imageUrl','') ~ '^https://((www\.)?cad-dz\.com|(www\.)?energical\.com|(www\.)?mbb-dz\.com)/' then v_item->>'imageUrl'
          else null end,
        'demo_reuse_rights', 'unverified',
        'demo_batch_id', v_key,
        'demo_imported_by', v_uid
      )),
      null,
      coalesce(nullif(left(trim(coalesce(v_item->>'category','')), 120), ''), 'Plomberie / sanitaire'),
      0,
      0,
      v_tax_bps,
      false,
      false,
      true
    ) returning id into v_product_id;

    v_created := v_created + 1;
  end loop;

  v_result := jsonb_build_object(
    'organization_id', v_org,
    'created', v_created,
    'skipped', v_skipped,
    'demo_only', true,
    'public', false,
    'active', false,
    'stock_movements_created', 0
  );

  insert into public.mutation_receipts (
    organization_id, idempotency_key, payload_hash, entity_type, entity_id, result
  ) values (
    v_org, v_key, v_hash, 'demo_product_import', null, v_result
  );

  return v_result || jsonb_build_object('replayed', false);
end;
$function$

         or (
           v_source_url ~ '^https://(www\\.)?mbb-dz\\.com/#product-[A-Z0-9-]+
       ) then
      raise exception 'invalid_demo_product_source_or_name' using errcode = '22023';
    end if;

    if v_source_url = any(v_seen) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_seen := array_append(v_seen, v_source_url);

    v_sku := 'DEMO-SCRAPE-' || upper(substr(md5(v_source_url), 1, 12));

    select p.id into v_product_id
    from public.products p
    where p.organization_id = v_org and p.sku = v_sku;

    if found then
      if exists (
        select 1 from public.products p
        where p.organization_id = v_org and p.id = v_product_id
          and p.is_demo = true and p.metadata->>'demo_source_url' = v_source_url
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      raise exception 'demo_import_sku_collision' using errcode = '23505';
    end if;

    insert into public.products (
      organization_id, sku, name, description, product_type, unit,
      track_stock, allow_negative_stock, is_active, metadata, barcode, category,
      unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public, is_demo
    ) values (
      v_org,
      v_sku,
      v_name,
      nullif(left(trim(coalesce(v_item->>'description','')), 4000), ''),
      'standard',
      coalesce(nullif(left(trim(coalesce(v_item->>'unit','')), 40), ''), 'pièce'),
      false,
      false,
      false,
      jsonb_strip_nulls(jsonb_build_object(
        'demo', true,
        'demo_source', case
          when v_source_url ~ '^https://(www\.)?cad-dz\.com/' then 'CAD Algérie'
          when v_source_url ~ '^https://(www\.)?energical\.com/' then 'Energical'
          else 'MBB Algérie' end,
        'demo_source_url', v_source_url,
        'demo_source_id', nullif(left(trim(coalesce(v_item->>'sourceId','')), 160), ''),
        'demo_brand', nullif(left(trim(coalesce(v_item->>'brand','')), 120), ''),
        'demo_manufacturer_reference', nullif(left(trim(coalesce(v_item->>'manufacturerReference','')), 120), ''),
        'demo_barcode_candidate', nullif(left(trim(coalesce(v_item->>'barcode','')), 32), ''),
        'demo_source_price', case when coalesce(v_item->>'sourcePrice','') ~ '^[0-9]+(\.[0-9]{1,4})?$'
          then to_jsonb((v_item->>'sourcePrice')::numeric) else null end,
        'demo_source_currency', nullif(upper(left(trim(coalesce(v_item->>'sourceCurrency','')), 3)), ''),
        'demo_source_image_url', case
          when coalesce(v_item->>'imageUrl','') ~ '^https://((www\.)?cad-dz\.com|(www\.)?energical\.com|(www\.)?mbb-dz\.com)/' then v_item->>'imageUrl'
          else null end,
        'demo_reuse_rights', 'unverified',
        'demo_batch_id', v_key,
        'demo_imported_by', v_uid
      )),
      null,
      coalesce(nullif(left(trim(coalesce(v_item->>'category','')), 120), ''), 'Plomberie / sanitaire'),
      0,
      0,
      v_tax_bps,
      false,
      false,
      true
    ) returning id into v_product_id;

    v_created := v_created + 1;
  end loop;

  v_result := jsonb_build_object(
    'organization_id', v_org,
    'created', v_created,
    'skipped', v_skipped,
    'demo_only', true,
    'public', false,
    'active', false,
    'stock_movements_created', 0
  );

  insert into public.mutation_receipts (
    organization_id, idempotency_key, payload_hash, entity_type, entity_id, result
  ) values (
    v_org, v_key, v_hash, 'demo_product_import', null, v_result
  );

  return v_result || jsonb_build_object('replayed', false);
end;
$function$

           and coalesce(trim(v_item->>'sourceId'), '') ~ '^[A-Z0-9-]{3,160}
       ) then
      raise exception 'invalid_demo_product_source_or_name' using errcode = '22023';
    end if;

    if v_source_url = any(v_seen) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_seen := array_append(v_seen, v_source_url);

    v_sku := 'DEMO-SCRAPE-' || upper(substr(md5(v_source_url), 1, 12));

    select p.id into v_product_id
    from public.products p
    where p.organization_id = v_org and p.sku = v_sku;

    if found then
      if exists (
        select 1 from public.products p
        where p.organization_id = v_org and p.id = v_product_id
          and p.is_demo = true and p.metadata->>'demo_source_url' = v_source_url
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      raise exception 'demo_import_sku_collision' using errcode = '23505';
    end if;

    insert into public.products (
      organization_id, sku, name, description, product_type, unit,
      track_stock, allow_negative_stock, is_active, metadata, barcode, category,
      unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public, is_demo
    ) values (
      v_org,
      v_sku,
      v_name,
      nullif(left(trim(coalesce(v_item->>'description','')), 4000), ''),
      'standard',
      coalesce(nullif(left(trim(coalesce(v_item->>'unit','')), 40), ''), 'pièce'),
      false,
      false,
      false,
      jsonb_strip_nulls(jsonb_build_object(
        'demo', true,
        'demo_source', case
          when v_source_url ~ '^https://(www\.)?cad-dz\.com/' then 'CAD Algérie'
          when v_source_url ~ '^https://(www\.)?energical\.com/' then 'Energical'
          else 'MBB Algérie' end,
        'demo_source_url', v_source_url,
        'demo_source_id', nullif(left(trim(coalesce(v_item->>'sourceId','')), 160), ''),
        'demo_brand', nullif(left(trim(coalesce(v_item->>'brand','')), 120), ''),
        'demo_manufacturer_reference', nullif(left(trim(coalesce(v_item->>'manufacturerReference','')), 120), ''),
        'demo_barcode_candidate', nullif(left(trim(coalesce(v_item->>'barcode','')), 32), ''),
        'demo_source_price', case when coalesce(v_item->>'sourcePrice','') ~ '^[0-9]+(\.[0-9]{1,4})?$'
          then to_jsonb((v_item->>'sourcePrice')::numeric) else null end,
        'demo_source_currency', nullif(upper(left(trim(coalesce(v_item->>'sourceCurrency','')), 3)), ''),
        'demo_source_image_url', case
          when coalesce(v_item->>'imageUrl','') ~ '^https://((www\.)?cad-dz\.com|(www\.)?energical\.com|(www\.)?mbb-dz\.com)/' then v_item->>'imageUrl'
          else null end,
        'demo_reuse_rights', 'unverified',
        'demo_batch_id', v_key,
        'demo_imported_by', v_uid
      )),
      null,
      coalesce(nullif(left(trim(coalesce(v_item->>'category','')), 120), ''), 'Plomberie / sanitaire'),
      0,
      0,
      v_tax_bps,
      false,
      false,
      true
    ) returning id into v_product_id;

    v_created := v_created + 1;
  end loop;

  v_result := jsonb_build_object(
    'organization_id', v_org,
    'created', v_created,
    'skipped', v_skipped,
    'demo_only', true,
    'public', false,
    'active', false,
    'stock_movements_created', 0
  );

  insert into public.mutation_receipts (
    organization_id, idempotency_key, payload_hash, entity_type, entity_id, result
  ) values (
    v_org, v_key, v_hash, 'demo_product_import', null, v_result
  );

  return v_result || jsonb_build_object('replayed', false);
end;
$function$

           and split_part(v_source_url, '#product-', 2) = upper(trim(v_item->>'sourceId'))
         )
       ) then
      raise exception 'invalid_demo_product_source_or_name' using errcode = '22023';
    end if;

    if v_source_url = any(v_seen) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_seen := array_append(v_seen, v_source_url);

    v_sku := 'DEMO-SCRAPE-' || upper(substr(md5(v_source_url), 1, 12));

    select p.id into v_product_id
    from public.products p
    where p.organization_id = v_org and p.sku = v_sku;

    if found then
      if exists (
        select 1 from public.products p
        where p.organization_id = v_org and p.id = v_product_id
          and p.is_demo = true and p.metadata->>'demo_source_url' = v_source_url
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      raise exception 'demo_import_sku_collision' using errcode = '23505';
    end if;

    insert into public.products (
      organization_id, sku, name, description, product_type, unit,
      track_stock, allow_negative_stock, is_active, metadata, barcode, category,
      unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public, is_demo
    ) values (
      v_org,
      v_sku,
      v_name,
      nullif(left(trim(coalesce(v_item->>'description','')), 4000), ''),
      'standard',
      coalesce(nullif(left(trim(coalesce(v_item->>'unit','')), 40), ''), 'pièce'),
      false,
      false,
      false,
      jsonb_strip_nulls(jsonb_build_object(
        'demo', true,
        'demo_source', case
          when v_source_url ~ '^https://(www\.)?cad-dz\.com/' then 'CAD Algérie'
          when v_source_url ~ '^https://(www\.)?energical\.com/' then 'Energical'
          else 'MBB Algérie' end,
        'demo_source_url', v_source_url,
        'demo_source_id', nullif(left(trim(coalesce(v_item->>'sourceId','')), 160), ''),
        'demo_brand', nullif(left(trim(coalesce(v_item->>'brand','')), 120), ''),
        'demo_manufacturer_reference', nullif(left(trim(coalesce(v_item->>'manufacturerReference','')), 120), ''),
        'demo_barcode_candidate', nullif(left(trim(coalesce(v_item->>'barcode','')), 32), ''),
        'demo_source_price', case when coalesce(v_item->>'sourcePrice','') ~ '^[0-9]+(\.[0-9]{1,4})?$'
          then to_jsonb((v_item->>'sourcePrice')::numeric) else null end,
        'demo_source_currency', nullif(upper(left(trim(coalesce(v_item->>'sourceCurrency','')), 3)), ''),
        'demo_source_image_url', case
          when coalesce(v_item->>'imageUrl','') ~ '^https://((www\.)?cad-dz\.com|(www\.)?energical\.com|(www\.)?mbb-dz\.com)/' then v_item->>'imageUrl'
          else null end,
        'demo_reuse_rights', 'unverified',
        'demo_batch_id', v_key,
        'demo_imported_by', v_uid
      )),
      null,
      coalesce(nullif(left(trim(coalesce(v_item->>'category','')), 120), ''), 'Plomberie / sanitaire'),
      0,
      0,
      v_tax_bps,
      false,
      false,
      true
    ) returning id into v_product_id;

    v_created := v_created + 1;
  end loop;

  v_result := jsonb_build_object(
    'organization_id', v_org,
    'created', v_created,
    'skipped', v_skipped,
    'demo_only', true,
    'public', false,
    'active', false,
    'stock_movements_created', 0
  );

  insert into public.mutation_receipts (
    organization_id, idempotency_key, payload_hash, entity_type, entity_id, result
  ) values (
    v_org, v_key, v_hash, 'demo_product_import', null, v_result
  );

  return v_result || jsonb_build_object('replayed', false);
end;
$function$

