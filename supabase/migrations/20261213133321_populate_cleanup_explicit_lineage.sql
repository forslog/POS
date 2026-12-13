-- Make batch cleanup rely on explicit lineage columns, not JSON metadata.
do $$
declare
  d text;
  old text;
  replacement text;
begin
  d := pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);

  old := 'delete from public.web_order_lines where organization_id=v_org and order_id=v_order;';
  replacement := 'delete from public.web_order_lines where organization_id=v_org and order_id=v_order and is_demo=true and demo_population_batch_id=v_batch;';
  if position(replacement in d)=0 then
    if position(old in d)=0 then raise exception 'cleanup_order_lines_anchor_missing'; end if;
    d := replace(d,old,replacement);
  end if;

  old := 'delete from public.web_orders where organization_id=v_org and id=v_order;';
  replacement := 'delete from public.web_orders where organization_id=v_org and id=v_order and is_demo=true and demo_population_batch_id=v_batch;';
  if position(replacement in d)=0 then
    if position(old in d)=0 then raise exception 'cleanup_orders_anchor_missing'; end if;
    d := replace(d,old,replacement);
  end if;

  old := 'where s.organization_id=v_org and s.id=any(v_row.supplier_ids)';
  replacement := 'where s.organization_id=v_org and s.id=any(v_row.supplier_ids) and s.is_demo=true and s.demo_population_batch_id=v_batch';
  if position(replacement in d)=0 then
    if position(old in d)=0 then raise exception 'cleanup_suppliers_anchor_missing'; end if;
    d := replace(d,old,replacement);
  end if;

  old := 'and metadata->>''demo_population_batch_id''=v_batch::text;';
  replacement := 'and is_demo=true and demo_population_batch_id=v_batch;';
  if position(replacement in d)=0 then
    if position(old in d)=0 then raise exception 'cleanup_metadata_batch_anchor_missing'; end if;
    d := replace(d,old,replacement);
  end if;

  old := 'where c.organization_id=v_org and c.id=any(v_row.category_ids)';
  replacement := 'where c.organization_id=v_org and c.id=any(v_row.category_ids) and c.is_demo=true and c.demo_population_batch_id=v_batch';
  if position(replacement in d)=0 then
    if position(old in d)=0 then raise exception 'cleanup_categories_anchor_missing'; end if;
    d := replace(d,old,replacement);
  end if;

  execute d;
end $$;
