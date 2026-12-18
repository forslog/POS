# Supabase baseline reconciliation — 2026-12-18

## Scope and safety

- Supabase project: `mevzxtxsctuxmogywwyw`
- Repository: `forslog/POS`
- Branch: `main`
- Repository HEAD at audit: `8d23df23c8fa38fab76fdcecfe051083c0ee6ce6`
- PostgreSQL: `17.12`

Read-only database audit except for rollback-only SQL regression tests. No persistent business rows, Auth users, Storage objects, project settings, migrations, or database privileges were changed by this audit. The only repository change is the correction of the stale SQL regression test documented below.

## Migration reconciliation

| Measure | Count |
|---|---:|
| Local `supabase/migrations/*.sql` files | 154 |
| Remote migration history entries | 167 |
| Exact migration-name matches | 153 |
| Same-name entries with different timestamps | 10 |
| Remote entries without a same-name local SQL file | 14 |
| Local SQL files absent from remote history by name | 1 |

### Remote history entries without local source

Seven foundational migrations remain unavailable locally:

- `20261211212100_pos_core_schema_and_storage`
- `20261211212229_pos_integrity_bootstrap_and_privileges`
- `20261211212325_pos_compat_returns_expenses_and_bootstrap`
- `20261211212348_lock_down_admin_rpc_and_helpers`
- `20261211212449_pos_store_scoped_rls_storefront_and_realtime`
- `20261211212614_pos_public_catalog_and_scoped_access`
- `20261211212831_pos_updated_at_and_ledger_immutability`

Five historical entries also lack same-name local source:

- `20261212190030_pending_membership_requests_and_admin_notifications`
- `20261212190052_membership_requests_allow_multi_org_and_validate_decision`
- `20261212190504_system_owner_initial_organization_admin_assignment`
- `20261212190519_system_owner_initial_organization_admin_assignment` (same name, distinct remote version)
- `20261212191404_20261212230000_pos_multi_cart_drafts`

Two recent entries have no same-name local source:

- `20261217192841_assign_org_store_access_by_email_hardening`
- `20261217193041_assign_org_store_access_by_email_owner_role_guard`

The single local-only file is `20261217180000_web_order_optional_invoice_vat.sql`; it is not present in the remote migration history.

Ten matched names use different local and remote timestamps. This is a version-label mismatch, not proof that their SQL content differs. Do not run `migration repair`, reset, or rewrite history to make the counts align. The seven foundational sources must not be fabricated. The two recent missing sources require recovery from trusted Git history or a reviewed live-schema baseline before a clean replay can be claimed.

## Live RLS and table grants

- 75 public base tables were inspected; all 75 have RLS enabled.
- 205 public RLS policies are present.
- Seven public tables have no policies: `cloud_outbox`, `demo_population_batches`, `mutation_receipts`, `organization_invitations`, `pos_cart_drafts`, `schema_versions`, and `sync_cursors`.
- For all seven, neither `anon` nor `authenticated` has direct SELECT, INSERT, UPDATE, or DELETE table privileges. Their no-policy state is therefore consistent with their current server/RPC-only access model.

No blanket policy or GRANT changes are indicated by this inventory.

## SECURITY DEFINER live inventory

The live database currently contains 107 SECURITY DEFINER functions across `public` and `private`:

| Measure | Count |
|---|---:|
| SECURITY DEFINER functions | 107 |
| With explicit function configuration | 107 |
| With empty `search_path` | 97 |
| Executable by `anon` | 2 |
| Executable by `authenticated` | 88 |

The two anonymous-executable public functions are the intended storefront read APIs:

- `public.pos_get_public_storefront(text)`
- `public.pos_list_public_storefronts()`

They are explicitly reviewed in `docs/SECURITY_DEFINER_REVIEW.md`. Do not revoke them without replacing the public storefront contract. Their exposure remains a warning to validate against the intended publication rules and returned-field projection.

The Supabase advisor reports 78 authenticated-executable SECURITY DEFINER functions in the exposed `public` schema. This is not itself proof of a vulnerability: each RPC needs caller, role, tenant, and scope checks. The additional authenticated-executable private functions include authorization helpers and demo operations.

### Populate helper ACL clarification

Four private demo helpers have explicit `authenticated` EXECUTE grants:

- `private.pos_populate_demo_data_internal(jsonb)`
- `private.pos_cleanup_demo_population_internal(jsonb)`
- `private.pos_cleanup_demo_products_internal(jsonb)`
- `private.pos_import_demo_products_internal(jsonb)`

These grants are intentional dependencies of their public `SECURITY INVOKER` wrappers. The helpers independently require `auth.uid()` and validate organization membership/role before operating. Revoking these grants without changing the wrapper execution model would break those public workflows. The private schema is not usable by `anon`; do not classify these four grants as a privilege regression solely because they exist.

## Regression tests executed against the connected Supabase project

All three tests completed successfully. They are read-only or transaction/rollback-only:

- `supabase/tests/security_definer_negative_acl.sql` — PASS
- `supabase/tests/security_definer_internal_acl.sql` — PASS
- `supabase/tests/system_owner_security.sql` — PASS

The negative ACL test was stale in three ways: it called the legacy `bootstrap_organization` signature, called Populate helpers with removed positional signatures, and incorrectly expected authenticated execution to be revoked from helpers required by SECURITY INVOKER wrappers. The test now checks current signatures, preserves the intentional grants, verifies missing Auth identity is rejected with SQLSTATE `28000`, and retains the anonymous/private and Founder-boundary assertions.

No SQL migration or live privilege change was needed for this test correction.

## Remaining security/configuration work

- Supabase Auth leaked-password protection is still disabled (advisor warning); this is an Auth project setting, not a SQL migration. Enable only after checking the intended sign-in methods and rollout impact.
- Keep reviewing the two anonymous storefront RPCs and the authenticated SECURITY DEFINER RPC set by actual caller authorization and tenant-boundary tests, not blanket revocation.
- The migration source gap remains a P0 reproducibility blocker.
- At the time of this snapshot, CI for the test-fix commit was still pending. Do not mark the commit CI-green until the matching GitHub Actions run completes successfully.

## Decision

**Migration baseline is not yet reproducible.** Preserve the live database and migration history. Recover missing source material and build a disposable replay baseline before any reset or migration-history repair.


## Follow-up — optional invoice VAT applied and migration inventory reconciled

### Applied migration

- Applied through the connected Supabase project as migration `20261218120523_web_order_optional_invoice_vat`.
- The migration adds `web_orders.requires_invoice`, updates `pos_create_web_order(jsonb)` to calculate VAT only when requested, adds VAT to the order total only for invoice orders, and exposes the flag in `pos_list_my_web_orders()`.
- The local source is now `supabase/migrations/20261218120523_web_order_optional_invoice_vat.sql`.
- The earlier unapplied local file `20261217180000_web_order_optional_invoice_vat.sql` was removed to prevent a stale/out-of-order pending migration.
- Live verification confirms the column exists and both RPC definitions contain `requires_invoice`.

### Checkout regression tests

- `supabase/tests/web_order_invoice_vat.sql` — **PASS** against the connected project, rollback-only. Covers invoice off/on, line and order tax, total calculation, persistence, idempotent replay, and customer order history.
- `supabase/tests/web_order_private_tracking_token.sql` — **PASS** after correcting its fixture to use the delivery zone's actual commune instead of a hardcoded value. The test still verifies token hashing, replay, and that the raw token is not persisted in the mutation receipt.

### Updated migration inventory

After adding the applied migration source and removing the stale pending file:

| Measure | Count |
|---|---:|
| Local migration files | 154 |
| Remote migration history entries | 168 |
| Exact migration-name matches | 154 |
| Same-name entries with different timestamps | 10 |
| Remote entries without same-name local source | 14 |
| Local-only migration files | 0 |

The 14 remote entries without same-name source remain listed above. The current live definition of `public.pos_assign_organization_member_by_email(jsonb)` was normalized and compared with the local `20261217196000_assign_org_store_access_by_email.sql` function body; they are identical. This proves the final function body is represented locally, but does not prove that every side effect of the two separately recorded remote migrations is represented.

### Additional rollback-only test results

The following tests also passed against the connected project:

- `supabase/tests/customer_account_tenancy.sql`
- `supabase/tests/customer_account_license_lifecycle.sql`
- `supabase/tests/organization_invitations.sql`
- `supabase/tests/security_definer_negative_acl.sql`
- `supabase/tests/security_definer_internal_acl.sql`
- `supabase/tests/system_owner_security.sql`

No destructive reset, data cleanup, or migration-history repair was performed.

### CI

GitHub Actions for the latest test/documentation commits must still be checked by matching `head_sha`; the connected database tests above do not substitute for CI or native application E2E.


## Follow-up — storefront privacy and SECURITY DEFINER guard regression

- `supabase/tests/public_storefront_privacy.sql` — **PASS**. The public storefront projection remains availability-only and does not expose exact stock or sales metrics.
- `supabase/tests/security_surface_regression.sql` initially failed because its static guard detector did not recognize the customer-account authorization helpers used by two SECURITY DEFINER RPCs: `private.has_customer_account_role` and `private.has_customer_account_organization_role`.
- Live definitions of both helpers were inspected: each requires `auth.uid() IS NOT NULL`, an active account membership for the current UID, and an active customer account; role and organization scope are constrained by the helper arguments.
- The regression test now recognizes those helpers and separately asserts both helper definitions retain their `auth.uid()` guard. It then **PASS**es against the connected project.
- No RPC implementation or database privilege was changed for this finding; it was a false positive in the static test allow-list, not a confirmed authorization bypass.
