-- Trigger/internal SECURITY DEFINER functions must not be callable by API roles.
-- Their triggers remain installed and PostgreSQL invokes them normally.
do $$
declare
  v_signature text;
  v_signatures text[] := array[
    'private.guard_organization_owner_membership()',
    'private.guard_organization_owner_uid()',
    'private.guard_stock_movement_during_count()',
    'private.initialize_stock_balance_from_ledger()',
    'private.on_category_tax_changed()',
    'private.on_org_default_tax_changed()',
    'private.recompute_org_product_tax(uuid)',
    'private.sync_product_effective_tax()'
  ];
begin
  foreach v_signature in array v_signatures loop
    if has_function_privilege('anon',v_signature,'EXECUTE')
       or has_function_privilege('authenticated',v_signature,'EXECUTE')
       or has_function_privilege('public',v_signature,'EXECUTE') then
      raise exception 'internal_security_definer_function_exposed: %',v_signature;
    end if;
  end loop;

  if not has_function_privilege('authenticated','private.has_org_role(uuid,text[])','EXECUTE')
     or not has_function_privilege('authenticated','private.is_system_owner()','EXECUTE') then
    raise exception 'required_authorization_helpers_unavailable';
  end if;
end $$;
