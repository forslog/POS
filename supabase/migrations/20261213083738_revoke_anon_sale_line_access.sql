-- sale_lines is an internal financial ledger. Public storefront access is provided only
-- through the bounded SECURITY DEFINER storefront RPC, never through direct table reads.
revoke all privileges on table public.sale_lines from anon;
