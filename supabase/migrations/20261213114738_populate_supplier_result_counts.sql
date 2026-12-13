-- Ensure the public result reports the full supplier/purchasing fixture counts.
do $migration$
declare
  v_definition text;
  v_updated text;
  v_old text := $old$'brands',cardinality(v_brand_ids),'customers',v_customer_count,'orders',v_order_count,$old$;
  v_new text := $new$'brands',cardinality(v_brand_ids),'suppliers',cardinality(v_supplier_ids),'purchase_orders',cardinality(v_purchase_order_ids),
      'goods_receipts',cardinality(v_goods_receipt_ids),'customers',v_customer_count,'orders',v_order_count,$new$;
begin
  v_definition:=pg_get_functiondef('private.pos_populate_demo_data_internal(jsonb)'::regprocedure);
  v_updated:=replace(v_definition,v_old,v_new);
  if v_updated=v_definition and position(v_new in v_definition)=0 then
    raise exception 'populate_supplier_result_count_patch_anchor_missing';
  end if;
  if v_updated<>v_definition then execute v_updated; end if;
end
$migration$;
