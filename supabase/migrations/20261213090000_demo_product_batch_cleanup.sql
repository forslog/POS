-- Transactional cleanup of imported scraper demo products by organization + optional batch.
-- Strictly preserves any product referenced in business/inventory documents or non-zero balances.
create schema if not exists private;

create or replace function private.pos_cleanup_demo_products_internal(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id', '')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'), '');
  v_batch_id text := nullif(trim(p_request->>'batch_id'), '');
  v_cleanup_all boolean := coalesce((p_request->>'cleanup_all_imported')::boolean, false);
  v_product_ids_json jsonb := p_request->'product_ids';
  v_product_ids uuid[] := null;
  v_existing public.mutation_receipts%rowtype;
  v_hash text;
  v_prod record;
  v_is_referenced boolean;
  v_deleted integer := 0;
  v_protected integer := 0;
  v_deleted_ids uuid[] := array[]::uuid[];
  v_protected_items jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;

  if v_org is null
     or v_key is null
     or length(v_key) < 12
     or length(v_key) > 200 then
    raise exception 'invalid_demo_cleanup_request' using errcode = '22023';
  end if;

  if v_product_ids_json is not null then
    if jsonb_typeof(v_product_ids_json) <> 'array'
       or jsonb_array_length(v_product_ids_json) < 1
       or jsonb_array_length(v_product_ids_json) > 100 then
      raise exception 'invalid_demo_cleanup_product_ids' using errcode = '22023';
    end if;
    select array_agg(val::uuid)
    into v_product_ids
    from jsonb_array_elements_text(v_product_ids_json) as val;
  end if;

  if v_batch_id is null and v_product_ids is null and not v_cleanup_all then
    raise exception 'demo_cleanup_scope_required' using errcode = '22023';
  end if;

  if not private.has_org_role(v_org, array['owner', 'admin']) then
    raise exception 'demo_cleanup_permission_denied' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.organizations o
    where o.id = v_org
      and o.status = 'active'
      and o.deleted_at is null
  ) then
    raise exception 'organization_not_active' using errcode = '42501';
  end if;

  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':demo-cleanup:' || v_key, 3));

  select *
  into v_existing
  from public.mutation_receipts
  where organization_id = v_org
    and idempotency_key = v_key
  for update;

  if found then
    if v_existing.payload_hash <> v_hash then
      raise exception 'idempotency_key_payload_conflict' using errcode = '23505';
    end if;
    return v_existing.result || jsonb_build_object('replayed', true);
  end if;

  for v_prod in
    select p.id, p.sku, p.name, p.metadata
    from public.products p
    where p.organization_id = v_org
      and p.is_demo = true
      and p.deleted_at is null
      and coalesce((p.metadata->>'demo')::boolean, false) = true
      and nullif(trim(coalesce(p.metadata->>'demo_source_url', '')), '') is not null
      and p.sku like 'DEMO-SCRAPE-%'
      and (v_batch_id is null or p.metadata->>'demo_batch_id' = v_batch_id)
      and (v_product_ids is null or p.id = any(v_product_ids))
    order by p.created_at asc, p.id asc
    for update
  loop
    v_is_referenced :=
      exists (select 1 from public.sale_lines sl where sl.organization_id = v_org and sl.product_id = v_prod.id)
      or exists (select 1 from public.web_order_lines wol where wol.organization_id = v_org and wol.product_id = v_prod.id)
      or exists (select 1 from public.purchase_order_lines pol where pol.organization_id = v_org and pol.product_id = v_prod.id)
      or exists (select 1 from public.stock_movements sm where sm.organization_id = v_org and sm.product_id = v_prod.id)
      or exists (select 1 from public.stock_count_lines scl where scl.organization_id = v_org and scl.product_id = v_prod.id)
      or exists (select 1 from public.stock_reservations sr where sr.organization_id = v_org and sr.product_id = v_prod.id)
      or exists (select 1 from public.cart_lines cl where cl.organization_id = v_org and cl.product_id = v_prod.id)
      or exists (
        select 1
        from public.pos_cart_drafts d
        where d.organization_id = v_org
          and exists (
            select 1
            from jsonb_array_elements(d.items) item
            where item->>'product_id' = v_prod.id::text
          )
      )
      or exists (
        select 1
        from public.stock_balances sb
        where sb.organization_id = v_org
          and sb.product_id = v_prod.id
          and (sb.quantity_on_hand <> 0 or sb.quantity_reserved <> 0)
      );

    if v_is_referenced then
      v_protected := v_protected + 1;
      v_protected_items := v_protected_items || jsonb_build_array(jsonb_build_object(
        'id', v_prod.id,
        'sku', v_prod.sku,
        'name', v_prod.name
      ));
      continue;
    end if;

    delete from public.stock_balances
    where organization_id = v_org
      and product_id = v_prod.id
      and quantity_on_hand = 0
      and quantity_reserved = 0;

    delete from public.product_barcodes
    where organization_id = v_org
      and product_id = v_prod.id;

    delete from public.product_images
    where organization_id = v_org
      and product_id = v_prod.id;

    delete from public.product_prices
    where organization_id = v_org
      and product_id = v_prod.id;

    delete from public.product_variants
    where organization_id = v_org
      and product_id = v_prod.id;

    delete from public.products
    where organization_id = v_org
      and id = v_prod.id
      and is_demo = true;

    v_deleted := v_deleted + 1;
    v_deleted_ids := array_append(v_deleted_ids, v_prod.id);
  end loop;

  v_result := jsonb_build_object(
    'organization_id', v_org,
    'batch_id', v_batch_id,
    'deleted', v_deleted,
    'protected', v_protected,
    'deleted_ids', to_jsonb(v_deleted_ids),
    'protected_products', v_protected_items
  );

  insert into public.audit_logs (
    organization_id,
    actor_uid,
    entity_type,
    entity_id,
    action,
    after_data
  ) values (
    v_org,
    v_uid,
    'demo_product_cleanup',
    null,
    'demo_products.batch_cleanup',
    v_result
  );

  insert into public.mutation_receipts (
    organization_id,
    idempotency_key,
    payload_hash,
    entity_type,
    entity_id,
    result
  ) values (
    v_org,
    v_key,
    v_hash,
    'demo_product_cleanup',
    null,
    v_result
  );

  return v_result || jsonb_build_object('replayed', false);
end;
$$;

revoke all on function private.pos_cleanup_demo_products_internal(jsonb) from public;
revoke all on function private.pos_cleanup_demo_products_internal(jsonb) from anon;
grant usage on schema private to authenticated;
grant execute on function private.pos_cleanup_demo_products_internal(jsonb) to authenticated;

create or replace function public.pos_cleanup_demo_products(p_request jsonb)
returns jsonb
language sql
security invoker
set search_path = public, private, pg_temp
as $$
  select private.pos_cleanup_demo_products_internal(p_request);
$$;

revoke all on function public.pos_cleanup_demo_products(jsonb) from public;
revoke all on function public.pos_cleanup_demo_products(jsonb) from anon;
grant execute on function public.pos_cleanup_demo_products(jsonb) to authenticated;
