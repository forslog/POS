-- Align generated web orders with the application's supported fulfillment mode.
do $migration$
declare
  v_definition text;
  v_updated text;
  v_old text := $old$null,'delivery',v_delivery,v_payment,$old$;
  v_new text := $new$null,'home_delivery',v_delivery,v_payment,$new$;
begin
  v_definition:=pg_get_functiondef('private.pos_populate_demo_data_internal(jsonb)'::regprocedure);
  v_updated:=replace(v_definition,v_old,v_new);
  if v_updated=v_definition and position(v_new in v_definition)=0 then
    raise exception 'populate_home_delivery_patch_anchor_missing';
  end if;
  if v_updated<>v_definition then execute v_updated; end if;
end
$migration$;
