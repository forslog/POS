-- Read-only privilege regression test for inventory ledger/projection tables.
-- Run against the target Supabase schema; this test performs no writes.
do $$
begin
  if has_table_privilege('anon','public.stock_movements','TRUNCATE')
     or has_table_privilege('authenticated','public.stock_movements','TRUNCATE')
     or has_table_privilege('anon','public.stock_movements','INSERT')
     or has_table_privilege('authenticated','public.stock_movements','INSERT')
     or has_table_privilege('authenticated','public.stock_movements','UPDATE')
     or has_table_privilege('authenticated','public.stock_movements','DELETE')
     or has_table_privilege('anon','public.stock_balances','TRUNCATE')
     or has_table_privilege('authenticated','public.stock_balances','TRUNCATE')
     or has_table_privilege('anon','public.stock_counts','TRUNCATE')
     or has_table_privilege('authenticated','public.stock_counts','TRUNCATE')
     or has_table_privilege('anon','public.stock_count_lines','TRUNCATE')
     or has_table_privilege('authenticated','public.stock_count_lines','TRUNCATE') then
    raise exception 'inventory_client_write_privilege_still_granted';
  end if;

  if not has_table_privilege('authenticated','public.stock_counts','SELECT')
     or not has_table_privilege('authenticated','public.stock_count_lines','SELECT')
     or not has_table_privilege('authenticated','public.stock_balances','SELECT')
     or not has_table_privilege('authenticated','public.stock_movements','SELECT') then
    raise exception 'inventory_authenticated_read_missing';
  end if;

  if not has_function_privilege('authenticated','public.pos_start_stock_count(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_record_stock_count_line(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_finalize_stock_count(jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.pos_cancel_stock_count(jsonb)','EXECUTE') then
    raise exception 'inventory_rpc_execute_missing';
  end if;
end $$;
