-- Restrict inventory ledger/projection tables to read-only access from clients.
-- All writes must go through SECURITY DEFINER transactional RPCs.
-- RLS remains the row-level read boundary for authenticated users.
revoke all privileges on table
  public.stock_counts,
  public.stock_count_lines,
  public.stock_balances,
  public.stock_movements
from public, anon, authenticated;

grant select on table
  public.stock_counts,
  public.stock_count_lines,
  public.stock_balances,
  public.stock_movements
to authenticated;

-- Anonymous clients must not inspect inventory state.
