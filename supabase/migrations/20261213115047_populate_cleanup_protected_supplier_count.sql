-- Report suppliers kept active because they are referenced by non-Populate purchasing activity.
do $migration$
declare
  v_definition text;
  v_updated text;
  v_old text := $old$'deactivated_suppliers',cardinality(v_row.supplier_ids)-v_remaining_suppliers,$old$;
  v_new text := $new$'deactivated_suppliers',cardinality(v_row.supplier_ids)-v_remaining_suppliers,
      'protected_suppliers',v_remaining_suppliers,$new$;
begin
  v_definition:=pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);
  v_updated:=replace(v_definition,v_old,v_new);
  if v_updated=v_definition and position(v_new in v_definition)=0 then
    raise exception 'populate_protected_supplier_count_patch_anchor_missing';
  end if;
  if v_updated<>v_definition then execute v_updated; end if;
end
$migration$;
