-- Read-only privilege regression test for inventory ledger/projection tables.
-- Run against the target Supabase schema; this test performs no writes.
do $$
declare
  v_table text;
  v_privilege text;
  v_role text;
begin
  foreach v_table in array array[
    'public.stock_counts',
    'public.stock_count_lines',
    'public.stock_balances',
    'public.stock_movements'
  ] loop
    foreach v_role in array array['anon','authenticated'] loop
      foreach v_privilege in array array['INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'] loop
        if has_table_privilege(v_role,v_table,v_privilege) then
          raise exception 'inventory_client_privilege_unexpected: %.% %',v_role,v_table,v_privilege;
        end if;
      end loop;
    end loop;

    if has_table_privilege('anon',v_table,'SELECT') then
      raise exception 'inventory_anonymous_read_privilege_unexpected: %',v_table;
    end if;
    if not has_table_privilege('authenticated',v_table,'SELECT') then
      raise exception 'inventory_authenticated_read_missing: %',v_table;
    end if;
  end loop;

  if not has_function_privilege('authenticated','public.pos_start_stock_count(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_record_stock_count_line(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_finalize_stock_count(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_cancel_stock_count(jsonb)','EXECUTE') then
    raise exception 'inventory_rpc_execute_missing';
  end if;
end $$;
