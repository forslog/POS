-- Retain a demo web order if any line product has been used by a later non-Populate operation.
do $migration$
declare
  v_definition text;
  v_updated text;
  v_old text := $old$or exists(select 1 from public.order_status_history h where h.organization_id=v_org and h.order_id=v_order) then$old$;
  v_new text := $new$or exists(select 1 from public.order_status_history h where h.organization_id=v_org and h.order_id=v_order)
        or exists(select 1 from public.web_order_lines l where l.organization_id=v_org and l.order_id=v_order and l.product_id is not null and (
          exists(select 1 from public.sale_lines x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.purchase_order_lines x where x.organization_id=v_org and x.product_id=l.product_id and not (x.purchase_order_id=any(v_row.purchase_order_ids)))
          or exists(select 1 from public.stock_count_lines x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.stock_reservations x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.cart_lines x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.stock_movements m where m.organization_id=v_org and m.product_id=l.product_id and not (m.id=any(v_row.stock_movement_ids)))
          or exists(select 1 from public.stock_balances b where b.organization_id=v_org and b.product_id=l.product_id and not (b.id=any(v_row.stock_balance_ids))))) then$new$;
begin
  v_definition:=pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);
  v_updated:=replace(v_definition,v_old,v_new);
  if v_updated=v_definition and position('public.web_order_lines l where l.organization_id=v_org and l.order_id=v_order and l.product_id is not null' in v_definition)=0 then
    raise exception 'populate_order_product_reference_guard_patch_anchor_missing';
  end if;
  if v_updated<>v_definition then execute v_updated; end if;
end
$migration$;
