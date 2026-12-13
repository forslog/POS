-- Isolated opt-in checkout for Populate batches. The standard public checkout remains demo-blocked.
alter table public.organizations
  add column if not exists demo_checkout_enabled boolean not null default false;

comment on column public.organizations.demo_checkout_enabled is
  'Allows authenticated customers to place COD test orders containing only products from one active Populate batch. Disabled by default.';

create or replace function private.guard_public_web_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_demo_batch uuid;
begin
  if new.idempotency_key like 'web:%' then
    if not exists (
      select 1 from public.organizations o
      where o.id = new.organization_id
        and o.status = 'active'
        and o.deleted_at is null
        and o.public_storefront_enabled = true
    ) then
      raise exception 'public_storefront_not_enabled' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.stores s
      where s.organization_id = new.organization_id
        and s.id = new.store_id
        and s.status = 'active'
        and s.deleted_at is null
    ) then
      raise exception 'public_storefront_store_unavailable' using errcode = 'P0002';
    end if;

    v_demo_batch := nullif(current_setting('app.demo_checkout_batch_id', true), '')::uuid;
    if v_demo_batch is null then
      if new.is_demo or new.demo_population_batch_id is not null then
        raise exception 'demo_checkout_context_required' using errcode = '42501';
      end if;
    else
      if new.is_demo is distinct from true
         or new.demo_population_batch_id is distinct from v_demo_batch
         or new.idempotency_key not like ('web:demo:' || v_demo_batch::text || ':%')
         or not exists (
           select 1 from public.organizations o
           where o.id = new.organization_id and o.demo_checkout_enabled = true
         )
         or not exists (
           select 1 from public.demo_population_batches b
           where b.organization_id = new.organization_id
             and b.id = v_demo_batch and b.status in ('active','partial')
         ) then
        raise exception 'demo_checkout_not_enabled_or_batch_unavailable' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function private.guard_public_web_order_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_key text;
  v_order_is_demo boolean;
  v_order_batch uuid;
  v_product_is_demo boolean;
  v_product_batch uuid;
  v_demo_batch uuid;
begin
  select o.idempotency_key, o.is_demo, o.demo_population_batch_id
    into v_order_key, v_order_is_demo, v_order_batch
  from public.web_orders o
  where o.organization_id = new.organization_id and o.id = new.order_id;

  if v_order_key like 'web:%' then
    select p.is_demo, p.demo_population_batch_id
      into v_product_is_demo, v_product_batch
    from public.products p
    where p.organization_id = new.organization_id and p.id = new.product_id;

    v_demo_batch := nullif(current_setting('app.demo_checkout_batch_id', true), '')::uuid;
    if v_demo_batch is null then
      if coalesce(v_product_is_demo, true) or v_order_is_demo
         or v_order_batch is not null then
        raise exception 'demo_product_not_orderable' using errcode = '42501';
      end if;
    else
      if v_order_is_demo is distinct from true
         or v_order_batch is distinct from v_demo_batch
         or v_product_is_demo is distinct from true
         or v_product_batch is distinct from v_demo_batch
         or not exists (
           select 1 from public.organizations o
           where o.id = new.organization_id and o.demo_checkout_enabled = true
         )
         or not exists (
           select 1 from public.demo_population_batches b
           where b.organization_id = new.organization_id
             and b.id = v_demo_batch and b.status in ('active','partial')
         ) then
        raise exception 'demo_product_batch_mismatch_or_checkout_disabled' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.pos_set_demo_checkout_enabled(
  p_organization_id uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_organization_id is null or p_enabled is null then
    raise exception 'demo_checkout_configuration_required' using errcode = '22023';
  end if;
  if not private.has_org_role(p_organization_id, array['owner','admin']) then
    raise exception 'demo_checkout_permission_denied' using errcode = '42501';
  end if;
  if p_enabled and not exists (
    select 1
    from public.organizations o
    where o.id = p_organization_id
      and o.status = 'active' and o.deleted_at is null
      and o.public_storefront_enabled = true
  ) then
    raise exception 'public_storefront_must_be_enabled' using errcode = '23514';
  end if;
  if p_enabled and not exists (
    select 1
    from public.demo_population_batches b
    join public.products p on p.organization_id = b.organization_id
      and p.demo_population_batch_id = b.id
    where b.organization_id = p_organization_id
      and b.status in ('active','partial')
      and p.is_demo = true and p.is_public = true
      and p.is_active = true and p.deleted_at is null
  ) then
    raise exception 'active_public_populate_batch_required' using errcode = '23514';
  end if;

  update public.organizations
  set demo_checkout_enabled = p_enabled, updated_at = now()
  where id = p_organization_id;

  insert into public.audit_logs(
    organization_id, actor_uid, action, entity_type, entity_id, after_data
  ) values (
    p_organization_id, v_uid,
    case when p_enabled then 'demo_checkout.enabled' else 'demo_checkout.disabled' end,
    'organization', p_organization_id,
    jsonb_build_object('demo_checkout_enabled', p_enabled)
  );

  return jsonb_build_object(
    'organization_id', p_organization_id,
    'demo_checkout_enabled', p_enabled
  );
end;
$$;

create or replace function public.pos_create_demo_web_order(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_batch uuid := nullif(p_request->>'demo_batch_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_product_ids uuid[];
  v_movement_ids uuid[];
  v_balance_ids uuid[];
  v_order_id uuid;
  v_customer_id uuid;
  v_synthetic_uid uuid;
  v_original_claims text := current_setting('request.jwt.claims', true);
  v_original_sub text := current_setting('request.jwt.claim.sub', true);
  v_original_batch text := current_setting('app.populate_batch_id', true);
  v_original_org text := current_setting('app.populate_org_id', true);
  v_original_demo_batch text := current_setting('app.demo_checkout_batch_id', true);
  v_claims jsonb;
  v_checkout_request jsonb;
  v_result jsonb;
  v_item_count integer;
begin
  if v_uid is null then
    raise exception 'customer_authentication_required' using errcode = '28000';
  end if;
  if v_org is null or v_store is null or v_batch is null
     or v_key is null or length(v_key) < 8 or length(v_key) > 80
     or jsonb_typeof(p_request->'items') is distinct from 'array'
     or jsonb_array_length(p_request->'items') < 1
     or jsonb_array_length(p_request->'items') > 100 then
    raise exception 'invalid_demo_web_order_request' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.organizations o
    where o.id = v_org and o.status = 'active' and o.deleted_at is null
      and o.public_storefront_enabled = true and o.demo_checkout_enabled = true
  ) then
    raise exception 'demo_checkout_not_enabled' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.stores s
    where s.organization_id = v_org and s.id = v_store
      and s.status = 'active' and s.deleted_at is null
  ) then
    raise exception 'storefront_store_unavailable' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.demo_population_batches b
    where b.organization_id = v_org and b.id = v_batch
      and b.store_id = v_store and b.status in ('active','partial')
  ) then
    raise exception 'demo_population_batch_unavailable' using errcode = 'P0002';
  end if;

  select array_agg(distinct (x->>'product_id')::uuid)
    into v_product_ids
  from jsonb_array_elements(p_request->'items') x
  where nullif(x->>'product_id','') is not null;
  v_item_count := jsonb_array_length(p_request->'items');
  if coalesce(cardinality(v_product_ids),0) <> v_item_count then
    raise exception 'invalid_or_duplicate_demo_order_product' using errcode = '22023';
  end if;
  if (
    select count(*)
    from public.products p
    where p.organization_id = v_org
      and p.id = any(v_product_ids)
      and p.is_demo = true
      and p.demo_population_batch_id = v_batch
      and p.is_public = true and p.is_active = true and p.deleted_at is null
  ) <> cardinality(v_product_ids) then
    raise exception 'demo_products_must_belong_to_one_active_batch' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_org::text || ':demo-checkout:' || v_uid::text || ':' || v_batch::text || ':' || v_key, 29)
  );

  -- A deterministic synthetic customer identity prevents the standard checkout
  -- from updating or tagging the real customer's CRM record.
  v_synthetic_uid := md5(
    v_org::text || ':' || v_batch::text || ':' || v_uid::text || ':' || v_key
  )::uuid;
  v_claims := coalesce(auth.jwt(), '{}'::jsonb) || jsonb_build_object('sub', v_synthetic_uid::text);
  perform set_config('request.jwt.claims', v_claims::text, true);
  perform set_config('request.jwt.claim.sub', v_synthetic_uid::text, true);
  perform set_config('app.populate_batch_id', v_batch::text, true);
  perform set_config('app.populate_org_id', v_org::text, true);
  perform set_config('app.demo_checkout_batch_id', v_batch::text, true);

  v_checkout_request := p_request - 'demo_batch_id';
  v_checkout_request := jsonb_set(
    v_checkout_request,
    '{idempotency_key}',
    to_jsonb('demo:' || v_batch::text || ':' || v_key),
    true
  );
  v_result := public.pos_create_web_order(v_checkout_request);
  v_order_id := (v_result->>'order_id')::uuid;

  select o.customer_id into v_customer_id
  from public.web_orders o
  where o.organization_id = v_org and o.id = v_order_id
    and o.is_demo = true and o.demo_population_batch_id = v_batch;
  if v_customer_id is null then
    raise exception 'demo_checkout_order_lineage_missing' using errcode = '55000';
  end if;

  select coalesce(array_agg(m.id), '{}'::uuid[])
    into v_movement_ids
  from public.stock_movements m
  where m.organization_id = v_org
    and m.source_type = 'web_order' and m.source_id = v_order_id
    and m.is_demo = true and m.demo_population_batch_id = v_batch;

  select coalesce(array_agg(b.id), '{}'::uuid[])
    into v_balance_ids
  from public.stock_balances b
  where b.organization_id = v_org
    and b.product_id = any(v_product_ids)
    and b.is_demo = true and b.demo_population_batch_id = v_batch;

  update public.demo_population_batches b
  set order_ids = case when v_order_id = any(b.order_ids)
        then b.order_ids else array_append(b.order_ids, v_order_id) end,
      customer_ids = case when v_customer_id = any(b.customer_ids)
        then b.customer_ids else array_append(b.customer_ids, v_customer_id) end,
      stock_movement_ids = (
        select coalesce(array_agg(distinct id), '{}'::uuid[])
        from unnest(b.stock_movement_ids || v_movement_ids) as ids(id)
      ),
      stock_balance_ids = (
        select coalesce(array_agg(distinct id), '{}'::uuid[])
        from unnest(b.stock_balance_ids || v_balance_ids) as ids(id)
      )
  where b.organization_id = v_org and b.id = v_batch;

  perform set_config('request.jwt.claims', coalesce(v_original_claims, '{}'), true);
  perform set_config('request.jwt.claim.sub', coalesce(v_original_sub, ''), true);
  perform set_config('app.populate_batch_id', coalesce(v_original_batch, ''), true);
  perform set_config('app.populate_org_id', coalesce(v_original_org, ''), true);
  perform set_config('app.demo_checkout_batch_id', coalesce(v_original_demo_batch, ''), true);

  return v_result || jsonb_build_object(
    'is_demo', true, 'demo_batch_id', v_batch, 'payment_mode', 'cash_on_delivery_test'
  );
end;
$$;

-- Preserve the existing public catalogue contract while exposing only the opt-in
-- batch marker required by the checkout UI. The batch UUID is not a credential.
do $$
declare
  v_definition text;
  v_old text;
  v_new text;
begin
  v_definition := pg_get_functiondef('public.pos_get_public_storefront(text)'::regprocedure);

  v_old := '''country_code'', o.country_code)';
  v_new := '''country_code'', o.country_code, ''demo_checkout_enabled'', o.demo_checkout_enabled)';
  if position(v_new in v_definition) = 0 then
    if position(v_old in v_definition) = 0 then
      raise exception 'public_storefront_organization_json_anchor_missing';
    end if;
    v_definition := replace(v_definition, v_old, v_new);
  end if;

  v_old := '''tax_bps'', p.tax_bps, ''track_stock''';
  v_new := '''tax_bps'', p.tax_bps, ''is_demo'', p.is_demo, ''demo_population_batch_id'', case when p.is_demo then p.demo_population_batch_id else null end, ''track_stock''';
  if position(v_new in v_definition) = 0 then
    if position(v_old in v_definition) = 0 then
      raise exception 'public_storefront_product_json_anchor_missing';
    end if;
    v_definition := replace(v_definition, v_old, v_new);
  end if;

  execute v_definition;
end;
$$;

-- Initial order_placed tracking events are system-generated and do not make a
-- demo checkout operationally protected. Later status/delivery events still do.
do $$
declare
  v_definition text;
  v_old text := 'and (e.event_type<>''order_placed'' or e.actor_uid is distinct from v_row.created_by)';
  v_new text := 'and e.event_type<>''order_placed''';
begin
  v_definition := pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);
  if position(v_new in v_definition) = 0 then
    if position(v_old in v_definition) = 0 then
      raise exception 'populate_cleanup_initial_tracking_event_anchor_missing';
    end if;
    v_definition := replace(v_definition, v_old, v_new);
  end if;
  execute v_definition;
end;
$$;

-- Customer rows created by demo checkout carry explicit lineage columns. Cleanup
-- must use those columns rather than relying on legacy JSON metadata.
do $$
declare
  v_definition text;
  v_old text := 'delete from public.customers where organization_id=v_org and id=v_product' || chr(10) || '          and metadata->>''demo_population_batch_id''=v_batch::text;';
  v_new text := 'delete from public.customers where organization_id=v_org and id=v_product and is_demo=true and demo_population_batch_id=v_batch;';
begin
  v_definition := pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);
  if position(v_new in v_definition) = 0 then
    if position(v_old in v_definition) = 0 then
      raise exception 'populate_cleanup_customer_lineage_anchor_missing';
    end if;
    v_definition := replace(v_definition, v_old, v_new);
  end if;
  execute v_definition;
end;
$$;

revoke all on function public.pos_set_demo_checkout_enabled(uuid,boolean) from public, anon;
grant execute on function public.pos_set_demo_checkout_enabled(uuid,boolean) to authenticated;
revoke all on function public.pos_create_demo_web_order(jsonb) from public, anon;
grant execute on function public.pos_create_demo_web_order(jsonb) to authenticated;
revoke all on function private.guard_public_web_order() from public, anon, authenticated;
revoke all on function private.guard_public_web_order_line() from public, anon, authenticated;
