-- Transactional product creation and optimistic-concurrency updates.
create or replace function public.pos_create_product(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_warehouse uuid := nullif(p_request->>'warehouse_id','')::uuid;
  v_sku text := upper(trim(coalesce(p_request->>'sku','')));
  v_name text := trim(coalesce(p_request->>'name',''));
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_qty numeric := coalesce((p_request->>'initial_stock')::numeric,0);
  v_hash text;
  v_member public.organization_members%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_product public.products%rowtype;
  v_movement_id uuid;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if v_org is null or v_store is null or v_warehouse is null or v_key is null
     or length(v_key) < 8 or length(v_key) > 200 or v_sku = '' or v_name = ''
     or v_qty < 0 or v_qty > 100000000 then
    raise exception 'invalid_product_request' using errcode = '22023';
  end if;

  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active'
  for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'product_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id=v_org and s.member_id=v_member.id and s.store_id=v_store
  ) then raise exception 'store_scope_denied' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.warehouses w
    where w.organization_id=v_org and w.id=v_warehouse and w.store_id=v_store and w.status='active'
  ) then raise exception 'warehouse_scope_invalid' using errcode = '42501'; end if;

  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_key, 2));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash <> v_hash then
      raise exception 'idempotency_key_payload_conflict' using errcode = '23505';
    end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;

  insert into public.products (
    organization_id, sku, name, description, product_type, unit, track_stock,
    allow_negative_stock, is_active, metadata, barcode, category,
    unit_price_minor, cost_price_minor, tax_bps, allow_offline_sale, is_public
  ) values (
    v_org, v_sku, v_name, nullif(trim(coalesce(p_request->>'description','')),''),
    'standard', coalesce(nullif(trim(p_request->>'unit'),''),'pièce'), true,
    false, true,
    jsonb_strip_nulls(jsonb_build_object(
      'name_ar', nullif(trim(coalesce(p_request->>'name_ar','')),''),
      'image_url', nullif(trim(coalesce(p_request->>'image_url','')),''),
      'image_license_source', nullif(trim(coalesce(p_request->>'image_license_source','')),''),
      'is_exact_photo', coalesce((p_request->>'is_exact_photo')::boolean,false)
    )),
    nullif(trim(coalesce(p_request->>'barcode','')),''),
    nullif(trim(coalesce(p_request->>'category','')),''),
    greatest(0,coalesce((p_request->>'unit_price_minor')::bigint,0)),
    greatest(0,coalesce((p_request->>'cost_price_minor')::bigint,0)),
    greatest(0,least(10000,coalesce((p_request->>'tax_bps')::integer,1900))),
    coalesce((p_request->>'allow_offline_sale')::boolean,false),
    coalesce((p_request->>'is_public')::boolean,true)
  ) returning * into v_product;

  if v_qty > 0 then
    v_movement_id := gen_random_uuid();
    insert into public.stock_movements (
      id, organization_id, warehouse_id, product_id, movement_type,
      quantity_delta, unit_cost_minor, currency, source_type, source_id,
      idempotency_key, actor_uid, occurred_at
    ) values (
      v_movement_id, v_org, v_warehouse, v_product.id, 'adjustment',
      v_qty, v_product.cost_price_minor, 'DZD', 'product_initial_stock',
      v_product.id, v_key || ':initial-stock', v_uid, now()
    );
    insert into public.stock_balances (
      organization_id, warehouse_id, product_id, quantity_on_hand, quantity_reserved
    ) values (v_org, v_warehouse, v_product.id, v_qty, 0)
    on conflict (organization_id, warehouse_id, product_id, variant_id)
    do update set quantity_on_hand=public.stock_balances.quantity_on_hand + excluded.quantity_on_hand,
                  updated_at=now();
  end if;

  insert into public.audit_logs (
    organization_id, store_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    v_org, v_store, v_uid, 'product.created', 'product', v_product.id,
    jsonb_build_object('sku',v_product.sku,'name',v_product.name,'initial_stock',v_qty)
  );

  v_result := jsonb_build_object(
    'product_id',v_product.id,'organization_id',v_org,'sku',v_product.sku,
    'name',v_product.name,'barcode',v_product.barcode,'category',v_product.category,
    'description',v_product.description,'unit',v_product.unit,
    'unit_price_minor',v_product.unit_price_minor,'cost_price_minor',v_product.cost_price_minor,
    'tax_bps',v_product.tax_bps,'allow_offline_sale',v_product.allow_offline_sale,
    'is_public',v_product.is_public,'version',v_product.version,
    'metadata',v_product.metadata,'initial_stock',v_qty,'stock_movement_id',v_movement_id
  );
  insert into public.mutation_receipts (
    organization_id,idempotency_key,payload_hash,entity_type,entity_id,result
  ) values (v_org,v_key,v_hash,'product',v_product.id,v_result);
  return v_result || jsonb_build_object('replayed',false);
exception
  when unique_violation then
    raise exception 'product_sku_or_barcode_already_exists' using errcode = '23505';
end;
$$;

create or replace function public.pos_update_product(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_warehouse uuid := nullif(p_request->>'warehouse_id','')::uuid;
  v_product_id uuid := nullif(p_request->>'product_id','')::uuid;
  v_expected_version bigint := (p_request->>'expected_version')::bigint;
  v_patch jsonb := coalesce(p_request->'patch','{}'::jsonb);
  v_member public.organization_members%rowtype;
  v_before public.products%rowtype;
  v_after public.products%rowtype;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if v_org is null or v_store is null or v_warehouse is null or v_product_id is null
     or v_expected_version is null or jsonb_typeof(v_patch) <> 'object' then
    raise exception 'invalid_product_update_request' using errcode = '22023';
  end if;

  select * into v_member from public.organization_members m
  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status='active'
  for share;
  if not found or v_member.role not in ('owner','admin','manager') then
    raise exception 'product_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id=v_org and s.member_id=v_member.id and s.store_id=v_store
  ) then raise exception 'store_scope_denied' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.warehouses w
    where w.organization_id=v_org and w.id=v_warehouse and w.store_id=v_store and w.status='active'
  ) then raise exception 'warehouse_scope_invalid' using errcode = '42501'; end if;

  select * into v_before from public.products p
  where p.organization_id=v_org and p.id=v_product_id and p.deleted_at is null
  for update;
  if not found then raise exception 'product_not_found' using errcode = 'P0002'; end if;
  if v_before.version <> v_expected_version then
    raise exception 'product_version_conflict:%', v_before.version using errcode = '40001';
  end if;
  if v_patch ? 'unit_price_minor'
     and (v_patch->>'unit_price_minor')::bigint <> v_before.unit_price_minor
     and v_member.role not in ('owner','admin') then
    raise exception 'product_price_update_forbidden' using errcode = '42501';
  end if;

  update public.products set
    sku = upper(trim(coalesce(v_patch->>'sku',v_before.sku))),
    name = trim(coalesce(v_patch->>'name',v_before.name)),
    barcode = nullif(trim(coalesce(v_patch->>'barcode',coalesce(v_before.barcode,''))),''),
    category = nullif(trim(coalesce(v_patch->>'category',coalesce(v_before.category,''))),''),
    description = nullif(trim(coalesce(v_patch->>'description',coalesce(v_before.description,''))),''),
    unit = coalesce(nullif(trim(v_patch->>'unit'),''),v_before.unit),
    unit_price_minor = greatest(0,coalesce((v_patch->>'unit_price_minor')::bigint,v_before.unit_price_minor)),
    cost_price_minor = greatest(0,coalesce((v_patch->>'cost_price_minor')::bigint,v_before.cost_price_minor)),
    tax_bps = greatest(0,least(10000,coalesce((v_patch->>'tax_bps')::integer,v_before.tax_bps))),
    allow_offline_sale = coalesce((v_patch->>'allow_offline_sale')::boolean,v_before.allow_offline_sale),
    is_public = coalesce((v_patch->>'is_public')::boolean,v_before.is_public),
    metadata = v_before.metadata || jsonb_strip_nulls(jsonb_build_object(
      'name_ar', case when v_patch ? 'name_ar' then nullif(trim(v_patch->>'name_ar'),'') else v_before.metadata->>'name_ar' end,
      'image_url', case when v_patch ? 'image_url' then nullif(trim(v_patch->>'image_url'),'') else v_before.metadata->>'image_url' end,
      'image_license_source', case when v_patch ? 'image_license_source' then nullif(trim(v_patch->>'image_license_source'),'') else v_before.metadata->>'image_license_source' end,
      'is_exact_photo', case when v_patch ? 'is_exact_photo' then (v_patch->>'is_exact_photo')::boolean else (v_before.metadata->>'is_exact_photo')::boolean end
    )),
    version = version + 1, updated_at = now()
  where organization_id=v_org and id=v_product_id
  returning * into v_after;

  insert into public.audit_logs (
    organization_id,store_id,actor_uid,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_org,v_store,v_uid,'product.updated','product',v_product_id,
    jsonb_build_object('sku',v_before.sku,'name',v_before.name,'unit_price_minor',v_before.unit_price_minor,'version',v_before.version),
    jsonb_build_object('sku',v_after.sku,'name',v_after.name,'unit_price_minor',v_after.unit_price_minor,'version',v_after.version)
  );

  return jsonb_build_object(
    'product_id',v_after.id,'organization_id',v_org,'sku',v_after.sku,
    'name',v_after.name,'barcode',v_after.barcode,'category',v_after.category,
    'description',v_after.description,'unit',v_after.unit,
    'unit_price_minor',v_after.unit_price_minor,'cost_price_minor',v_after.cost_price_minor,
    'tax_bps',v_after.tax_bps,'allow_offline_sale',v_after.allow_offline_sale,
    'is_public',v_after.is_public,'version',v_after.version,'metadata',v_after.metadata
  );
exception
  when unique_violation then
    raise exception 'product_sku_or_barcode_already_exists' using errcode = '23505';
end;
$$;

revoke all on function public.pos_create_product(jsonb) from public, anon;
revoke all on function public.pos_update_product(jsonb) from public, anon;
grant execute on function public.pos_create_product(jsonb) to authenticated;
grant execute on function public.pos_update_product(jsonb) to authenticated;
