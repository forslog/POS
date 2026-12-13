-- Keep customer cart references protected during Populate cleanup.
do $migration$
declare
  v_definition text;
  v_updated text;
  v_old text := $old$or exists(select 1 from public.customer_addresses a where a.organization_id=v_org and a.customer_id=v_product) then$old$;
  v_new text := $new$or exists(select 1 from public.customer_addresses a where a.organization_id=v_org and a.customer_id=v_product)
        or exists(select 1 from public.carts c where c.organization_id=v_org and c.customer_id=v_product) then$new$;
begin
  v_definition:=pg_get_functiondef('private.pos_cleanup_demo_population_internal(jsonb)'::regprocedure);
  v_updated:=replace(v_definition,v_old,v_new);
  if v_updated=v_definition and position('public.carts c where c.organization_id=v_org and c.customer_id=v_product' in v_definition)=0 then
    raise exception 'populate_customer_cart_guard_patch_anchor_missing';
  end if;
  if v_updated<>v_definition then execute v_updated; end if;
end
$migration$;
