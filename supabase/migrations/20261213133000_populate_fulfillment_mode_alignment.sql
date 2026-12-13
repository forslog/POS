-- Keep generated demo orders aligned with the application fulfillment enum.
do $migration$
declare
  v_definition text;
  v_updated text;
begin
  v_definition := pg_get_functiondef('private.pos_populate_demo_data_internal(jsonb)'::regprocedure);
  v_updated := replace(v_definition, 'null,''delivery'',v_delivery,v_payment,', 'null,''home_delivery'',v_delivery,v_payment,');
  if v_updated = v_definition then
    if position('home_delivery' in v_definition) = 0 then
      raise exception 'populate_fulfillment_mode_replacement_not_found';
    end if;
  else
    execute v_updated;
  end if;
end
$migration$;
