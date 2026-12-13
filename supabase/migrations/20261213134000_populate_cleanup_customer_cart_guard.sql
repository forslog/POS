-- Protect generated customers that were later attached to a real shopping cart.
do $migration$
declare
  v_definition text;
  v_updated text;
  v_old text := 'or exists(select 1 from public.customer_addresses a where a.organization_id=v_org and a.customer_id=v_product) then';
  v_new text := 'or exists(select 1 from public.customer_addresses a where a.organization_id=v_org and a.customer_id=v_product)' ||
    ' or exists(select 1 from public.carts c where c.organization_id=v_org and c.customer_id=v_product) then';
begin
  v_definition := pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);
  v_updated := replace(v_definition,v_old,v_new);
  if v_updated=v_definition then
    if position('public.carts c where c.organization_id=v_org and c.customer_id=v_product' in v_definition)=0 then
      raise exception 'populate_customer_cart_guard_replacement_not_found';
    end if;
  else
    execute v_updated;
  end if;
end
$migration$;
