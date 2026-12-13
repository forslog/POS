-- Trigger/internal SECURITY DEFINER functions are not RPC endpoints.
-- PostgreSQL invokes trigger functions through their trigger binding; clients
-- do not need EXECUTE on these routines. Remove default PUBLIC execution.
revoke all on function private.guard_organization_owner_membership() from public, anon, authenticated;
revoke all on function private.guard_organization_owner_uid() from public, anon, authenticated;
revoke all on function private.guard_stock_movement_during_count() from public, anon, authenticated;
revoke all on function private.initialize_stock_balance_from_ledger() from public, anon, authenticated;
revoke all on function private.on_category_tax_changed() from public, anon, authenticated;
revoke all on function private.on_org_default_tax_changed() from public, anon, authenticated;
revoke all on function private.recompute_org_product_tax(uuid) from public, anon, authenticated;
revoke all on function private.sync_product_effective_tax() from public, anon, authenticated;
