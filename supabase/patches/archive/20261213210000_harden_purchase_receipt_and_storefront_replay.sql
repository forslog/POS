-- ARCHIVE ONLY — superseded by applied migrations:
-- 20261213213356_checkout_storefront_disabled_replay_guard.sql
-- 20261213213740_purchase_receipt_authorization_and_currency_hardening.sql
-- The old guarded patch is retained for audit history and MUST NOT be applied.
-- Additive hardening for supplier purchase orders, receipts and public checkout.
-- This migration is deliberately guarded: it refuses to patch a function whose
-- deployed definition no longer contains the audited anchors.
-- Apply only after the migration baseline has been reconciled.

alter table public.goods_receipt_lines
  add column if not exists variant_id uuid,
  add column if not exists is_demo boolean not null default false,
  add column if not exists demo_population_batch_id uuid;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.goods_receipt_lines'::regclass
      and conname = 'goods_receipt_lines_variant_fk'
  ) then
    alter table public.goods_receipt_lines
      add constraint goods_receipt_lines_variant_fk
      foreign key (organization_id, variant_id)
      references public.product_variants(organization_id, id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.goods_receipt_lines'::regclass
      and conname = 'goods_receipt_lines_demo_batch_fk'
  ) then
    alter table public.goods_receipt_lines
      add constraint goods_receipt_lines_demo_batch_fk
      foreign key (demo_population_batch_id)
      references public.demo_population_batches(id)
      on delete restrict;
  end if;
end;
$constraints$;

create index if not exists goods_receipt_lines_demo_batch_idx
  on public.goods_receipt_lines (demo_population_batch_id)
  where demo_population_batch_id is not null;

create unique index if not exists goods_receipt_lines_one_po_line_per_receipt_uq
  on public.goods_receipt_lines (organization_id, goods_receipt_id, purchase_order_line_id);

drop trigger if exists goods_receipt_lines_stamp_populate_demo on public.goods_receipt_lines;
create trigger goods_receipt_lines_stamp_populate_demo
before insert on public.goods_receipt_lines
for each row execute function private.stamp_populate_demo_row();

do $patch$
declare
  v_def text;
  v_new text;
  v_old text;
  v_replacement text;
begin
  -- 1) Public checkout: storefront availability must be checked before
  -- calculating or replaying an idempotency receipt.
  v_def := pg_get_functiondef('public.pos_create_web_order(jsonb)'::regprocedure);
  v_old := $old$  if not found then raise exception 'public_storefront_unavailable' using errcode = 'P0002'; end if;

  select * into v_store$old$;
  v_replacement := $new$  if not found then raise exception 'public_storefront_unavailable' using errcode = 'P0002'; end if;
  if v_org_row.public_storefront_enabled is not true then
    raise exception 'public_storefront_unavailable' using errcode = 'P0002';
  end if;

  select * into v_store$new$;
  if position(v_old in v_def) = 0 then
    if position('v_org_row.public_storefront_enabled is not true' in v_def) = 0 then
      raise exception 'checkout_patch_anchor_missing';
    end if;
  else
    v_new := replace(v_def, v_old, v_replacement);
    execute v_new;
  end if;

  -- 2) Purchase order creation: require an active organization, take its
  -- configured currency, and preserve/validate the selected product variant.
  v_def := pg_get_functiondef('public.pos_create_purchase_order(jsonb)'::regprocedure);

  v_old := E'  v_number text;\n  v_result jsonb;';
  v_replacement := E'  v_number text;\n  v_result jsonb;\n  v_currency text;\n  v_variant uuid := nullif(p_request->>''variant_id'','''')::uuid;\n  v_variant_row public.product_variants%rowtype;';
  if position(v_old in v_def) = 0 then
    raise exception 'purchase_order_declaration_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'  select * into v_member from public.organization_members m\n  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status=''active''\n  for share;';
  v_replacement := E'  select coalesce(nullif(trim(o.currency::text),''''),nullif(trim(o.default_currency::text),''''),''DZD'') into v_currency from public.organizations o\n  where o.id=v_org and o.status=''active'' and o.deleted_at is null\n  for share;\n  if not found then raise exception ''organization_not_active'' using errcode=''42501''; end if;\n\n  select * into v_member from public.organization_members m\n  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status=''active''\n  for share;';
  if position(v_old in v_def) = 0 then
    raise exception 'purchase_order_org_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'  if not found then raise exception ''purchase_product_unavailable'' using errcode=''P0002''; end if;\n\n  v_hash := md5((p_request - ''idempotency_key'')::text);';
  v_replacement := E'  if not found then raise exception ''purchase_product_unavailable'' using errcode=''P0002''; end if;\n  if v_variant is not null then\n    select * into v_variant_row from public.product_variants pv\n    where pv.organization_id=v_org and pv.id=v_variant and pv.product_id=v_product and pv.is_active\n    for share;\n    if not found then raise exception ''purchase_variant_unavailable'' using errcode=''P0002''; end if;\n  end if;\n\n  v_hash := md5((p_request - ''idempotency_key'')::text);';
  if position(v_old in v_def) = 0 then
    raise exception 'purchase_order_variant_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'v_org,v_store,v_warehouse,v_supplier,v_number,''ordered'',''DZD'',';
  v_replacement := E'v_org,v_store,v_warehouse,v_supplier,v_number,''ordered'',v_currency,';
  if position(v_old in v_def) = 0 then
    raise exception 'purchase_order_currency_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'    organization_id,purchase_order_id,product_id,description_snapshot,sku_snapshot,\n    quantity_ordered,quantity_received,unit_cost_minor,tax_rate\n  ) values (\n    v_org,v_po.id,v_product,v_product_row.name,v_product_row.sku,\n    v_qty,0,v_cost,v_product_row.tax_bps/10000.0';
  v_replacement := E'    organization_id,purchase_order_id,product_id,variant_id,description_snapshot,sku_snapshot,\n    quantity_ordered,quantity_received,unit_cost_minor,tax_rate\n  ) values (\n    v_org,v_po.id,v_product,v_variant,\n    case when v_variant is null then v_product_row.name else v_variant_row.name end,\n    case when v_variant is null then v_product_row.sku else v_variant_row.sku end,\n    v_qty,0,v_cost,v_product_row.tax_bps/10000.0';
  if position(v_old in v_def) = 0 then
    raise exception 'purchase_order_line_variant_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'''id'',v_line.id,''product_id'',v_product,''name'',v_line.description_snapshot,';
  v_replacement := E'''id'',v_line.id,''product_id'',v_product,''variant_id'',v_line.variant_id,''name'',v_line.description_snapshot,';
  if position(v_old in v_def) = 0 then
    raise exception 'purchase_order_result_variant_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);
  execute v_def;

  -- 3) Receipt posting: revalidate active organization/store/warehouse,
  -- strictly validate every supplied line, and retain currency/variant/demo lineage.
  v_def := pg_get_functiondef('public.pos_receive_purchase_order(jsonb)'::regprocedure);
  v_old := E'  select * into v_po from public.purchase_orders p\n  where p.organization_id=v_org and p.id=v_po_id for update;';
  v_replacement := E'  perform 1 from public.organizations o\n  where o.id=v_org and o.status=''active'' and o.deleted_at is null\n  for share;\n  if not found then raise exception ''organization_not_active'' using errcode=''42501''; end if;\n\n  select * into v_member from public.organization_members m\n  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status=''active''\n  for share;\n  if not found or v_member.role not in (''owner'',''admin'',''manager'') then\n    raise exception ''goods_receipt_permission_denied'' using errcode=''42501'';\n  end if;\n\n  select * into v_po from public.purchase_orders p\n  where p.organization_id=v_org and p.id=v_po_id for update;';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_authorization_lock_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);


  v_old := E'  v_result jsonb;';
  v_replacement := E'  v_result jsonb;';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_declaration_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'  v_has_items boolean := jsonb_typeof(p_request->''items'')=''array'' and jsonb_array_length(p_request->''items'')>0;';
  v_replacement := E'  v_has_items boolean := p_request ? ''items'';';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_items_presence_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'  if not found then raise exception ''purchase_order_not_found'' using errcode=''P0002''; end if;\n\n  select * into v_member from public.organization_members m\n  where m.organization_id=v_org and m.firebase_uid=v_uid and m.is_active and m.status=''active''\n  for share;\n  if not found or v_member.role not in (''owner'',''admin'',''manager'') then\n    raise exception ''goods_receipt_permission_denied'' using errcode=''42501'';\n  end if;';
  v_replacement := E'  if not found then raise exception ''purchase_order_not_found'' using errcode=''P0002''; end if;\n\n  perform 1 from public.stores s\n  where s.organization_id=v_org and s.id=v_po.store_id and s.status=''active'' and s.deleted_at is null\n  for share;\n  if not found then raise exception ''goods_receipt_store_inactive'' using errcode=''22023''; end if;\n  perform 1 from public.warehouses w\n  where w.organization_id=v_org and w.id=v_po.warehouse_id and w.store_id=v_po.store_id and w.status=''active''\n  for share;\n  if not found then raise exception ''goods_receipt_warehouse_inactive'' using errcode=''22023''; end if;';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_active_scope_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'  if v_items is not null and jsonb_typeof(v_items)<>''array'' then\n    raise exception ''invalid_goods_receipt_items'' using errcode=''22023'';\n  end if;';
  v_replacement := E'  if p_request ? ''items'' then\n    if jsonb_typeof(v_items)<>''array'' or jsonb_array_length(v_items)=0 or jsonb_array_length(v_items)>500 then\n      raise exception ''invalid_goods_receipt_items'' using errcode=''22023'';\n    end if;\n    if exists (\n      select 1 from jsonb_array_elements(v_items) e(value)\n      where jsonb_typeof(e.value)<>''object''\n        or coalesce(e.value->>''purchase_order_line_id'','''') !~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$''\n        or jsonb_typeof(e.value->''quantity'')<>''number''\n    ) then\n      raise exception ''invalid_goods_receipt_item'' using errcode=''22023'';\n    end if;\n    if exists (\n      select 1 from jsonb_array_elements(v_items) e(value)\n      group by (e.value->>''purchase_order_line_id'')::uuid having count(*)>1\n    ) then\n      raise exception ''duplicate_goods_receipt_line'' using errcode=''22023'';\n    end if;\n    if exists (\n      select 1 from jsonb_array_elements(v_items) e(value)\n      where not exists (\n        select 1 from public.purchase_order_lines l\n        where l.organization_id=v_org and l.purchase_order_id=v_po.id\n          and l.id=(e.value->>''purchase_order_line_id'')::uuid\n          and l.quantity_received<l.quantity_ordered\n      )\n    ) then\n      raise exception ''goods_receipt_line_not_in_purchase_order'' using errcode=''22023'';\n    end if;\n    if exists (\n      select 1 from jsonb_array_elements(v_items) e(value)\n      join public.purchase_order_lines l\n        on l.organization_id=v_org and l.purchase_order_id=v_po.id\n       and l.id=(e.value->>''purchase_order_line_id'')::uuid\n      where (e.value->>''quantity'')::numeric<=0\n         or (e.value->>''quantity'')::numeric>(l.quantity_ordered-l.quantity_received)\n    ) then\n      raise exception ''goods_receipt_quantity_invalid'' using errcode=''22023'';\n    end if;\n  end if;';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_payload_validation_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'      where item->>''purchase_order_line_id''=v_line.id::text\n      limit 1;';
  v_replacement := E'      where (item->>''purchase_order_line_id'')::uuid=v_line.id;';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_line_lookup_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'      v_line.unit_cost_minor,''DZD'',''purchase_order'',v_po.id,';
  v_replacement := E'      v_line.unit_cost_minor,v_po.currency,''purchase_order'',v_po.id,';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_currency_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);

  v_old := E'      organization_id,goods_receipt_id,purchase_order_line_id,product_id,quantity_received,unit_cost_minor\n    ) values(v_org,v_receipt.id,v_line.id,v_line.product_id,v_receiving,v_line.unit_cost_minor);';
  v_replacement := E'      organization_id,goods_receipt_id,purchase_order_line_id,product_id,variant_id,quantity_received,unit_cost_minor,is_demo,demo_population_batch_id\n    ) values(v_org,v_receipt.id,v_line.id,v_line.product_id,v_line.variant_id,v_receiving,v_line.unit_cost_minor,v_receipt.is_demo,v_receipt.demo_population_batch_id);';
  if position(v_old in v_def) = 0 then
    raise exception 'receipt_line_insert_anchor_missing';
  end if;
  v_def := replace(v_def, v_old, v_replacement);
  execute v_def;
end;
$patch$;

revoke all on function public.pos_create_web_order(jsonb) from public, anon;
grant execute on function public.pos_create_web_order(jsonb) to authenticated;

-- Existing purchase/receipt grants are intentionally preserved.


-- Prevent cross-tenant request IDs from being locked before authorization.
do $review_membership_lock$
declare
  v_def text;
  v_old text;
  v_replacement text;
begin
  v_def := pg_get_functiondef('public.pos_review_membership_request(uuid,text,text)'::regprocedure);
  v_old := E'  v_actor text := auth.uid()::text;\n  v_role text;';
  v_replacement := E'  v_actor text := auth.uid()::text;\n  v_role text;\n  v_org uuid;';
  if position(v_old in v_def)=0 then raise exception 'membership_review_declaration_anchor_missing'; end if;
  v_def := replace(v_def,v_old,v_replacement);

  v_old := E'  select * into v_request from public.membership_requests r where r.id=p_request_id for update;\n  if not found then raise exception ''membership_request_not_found'' using errcode=''P0002''; end if;\n  if not private.has_org_role(v_request.organization_id,array[''owner'',''admin'']) then\n    raise exception ''organization_admin_required'' using errcode=''42501'';\n  end if;';
  v_replacement := E'  select r.organization_id into v_org from public.membership_requests r where r.id=p_request_id;\n  if not found then raise exception ''membership_request_not_found'' using errcode=''P0002''; end if;\n  if not private.has_org_role(v_org,array[''owner'',''admin'']) then\n    raise exception ''organization_admin_required'' using errcode=''42501'';\n  end if;\n  select * into v_request from public.membership_requests r\n  where r.id=p_request_id and r.organization_id=v_org for update;\n  if not found then raise exception ''membership_request_not_found'' using errcode=''P0002''; end if;';
  if position(v_old in v_def)=0 then raise exception 'membership_review_lock_anchor_missing'; end if;
  v_def := replace(v_def,v_old,v_replacement);
  execute v_def;
end;
$review_membership_lock$;

do $review_role_change_lock$
declare
  v_def text;
  v_old text;
  v_replacement text;
begin
  v_def := pg_get_functiondef('public.pos_review_role_change_request(uuid,text)'::regprocedure);
  v_old := E'  v_actor text:=auth.uid()::text;\n  v_member public.organization_members%rowtype;';
  v_replacement := E'  v_actor text:=auth.uid()::text;\n  v_member public.organization_members%rowtype;\n  v_org uuid;';
  if position(v_old in v_def)=0 then raise exception 'role_change_review_declaration_anchor_missing'; end if;
  v_def := replace(v_def,v_old,v_replacement);

  v_old := E'  select * into v_request from public.membership_role_change_requests where id=p_request_id for update;\n  if not found then raise exception ''role_change_request_not_found'' using errcode=''P0002''; end if;\n  if not private.has_org_role(v_request.organization_id,array[''owner'',''admin'']) then\n    raise exception ''organization_admin_required'' using errcode=''42501'';\n  end if;';
  v_replacement := E'  select r.organization_id into v_org from public.membership_role_change_requests r where r.id=p_request_id;\n  if not found then raise exception ''role_change_request_not_found'' using errcode=''P0002''; end if;\n  if not private.has_org_role(v_org,array[''owner'',''admin'']) then\n    raise exception ''organization_admin_required'' using errcode=''42501'';\n  end if;\n  select * into v_request from public.membership_role_change_requests r\n  where r.id=p_request_id and r.organization_id=v_org for update;\n  if not found then raise exception ''role_change_request_not_found'' using errcode=''P0002''; end if;';
  if position(v_old in v_def)=0 then raise exception 'role_change_review_lock_anchor_missing'; end if;
  v_def := replace(v_def,v_old,v_replacement);
  execute v_def;
end;
$review_role_change_lock$;
