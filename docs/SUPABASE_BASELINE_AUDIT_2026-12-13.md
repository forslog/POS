# Supabase baseline audit — 2026-12-13

## Scope and safety

Project: `mevzxtxsctuxmogywwyw`  
Repository: `forslog/POS`  
Branch: `main`  
Repository HEAD observed: `c308b9c603d748153dfe529bb7dc861d222ab8d2`

This is a read-only inventory. No database rows, Auth users, Storage objects, project settings, OAuth providers, or migrations were changed. The previously granted test-environment reset authorization remains valid, but it is not an instruction to reset before a reproducible schema baseline and recovery path exist.

## Inventory snapshot

| Resource | Observed |
|---|---:|
| Public base tables | 70 |
| Public columns | 867 |
| Public RLS policies | 201 |
| Storage RLS policies | 19 |
| Functions in public/private | 80 |
| Non-internal triggers in public/private | 99 |
| Public indexes | 357 |
| Storage buckets | 5 |
| Auth users | 9 |
| Registered system owners | 1 |
| Organizations | 6 |
| Organization memberships | 7 |

Storage buckets observed (configuration must be preserved): `documents`, `imports-exports`, `organization-assets`, `product-images`, `receipts`. Only `product-images` is public. No Storage object cleanup was performed.

## Migration drift

- Local migration files on `main`: 94.
- Remote migration history entries: 103.
- Remote entries with no matching local SQL file: 10:
  - `pos_core_schema_and_storage`
  - `pos_integrity_bootstrap_and_privileges`
  - `pos_compat_returns_expenses_and_bootstrap`
  - `lock_down_admin_rpc_and_helpers`
  - `pos_store_scoped_rls_storefront_and_realtime`
  - `pos_public_catalog_and_scoped_access`
  - `pos_updated_at_and_ledger_immutability`
  - `pending_membership_requests_and_admin_notifications`
  - `membership_requests_allow_multi_org_and_validate_decision`
  - `20261212230000_pos_multi_cart_drafts`
- No duplicate normalized local migration names were found in the current tree.

The seven foundational migrations listed first are not reconstructible from the migration history names alone. The two membership migrations and multi-cart migration are also missing source SQL. Do not fabricate their contents or mark them as applied locally.

## Identity and commercial-model mismatch

Observed current schema:
- `organizations.owner_uid` is mandatory text.
- `organization_members.firebase_uid` is mandatory text and unique per organization. Despite the legacy column name, current application code compares it with Supabase Auth `user.id`; this is a Supabase UUID stored as text, not evidence that Firebase Auth is still used. Rename/migrate only after updating every dependent RPC, policy, trigger, and frontend query.
- `organization_members.role` is constrained to `owner/admin/manager/cashier/courier`.
- `subscriptions` and `entitlements` are organization-scoped.
- `roles` and `role_permissions` are organization-scoped.
- `private.system_owners` currently contains one row; the row is linked to an Auth user.

Target model already approved in `CLIENT_ACCOUNT_ORGANIZATION_MODEL.md`:
- Global Founder is separate from all customer accounts.
- Customer account (buyer/company) owns one or more organizations.
- `account_admin` is a customer-account scope, not an organization role.
- Organization memberships remain a separate relationship.
- Organization creation and entitlement quota enforcement must be transactional and serialized.
- Founder provisioning remains server-controlled; no client-side self-assignment.
- Supabase Auth user UUID must replace Firebase UID as the authoritative identity. Do not perform a blind rename or data conversion without reviewing every function, policy, trigger, RPC, and client call site.

## Security advisor snapshot

The Supabase security advisor returned:
- 8 tables with RLS enabled and no table policies. These include private/internal or server-managed tables; each must be classified as intentionally inaccessible versus missing policy before changing anything.
- 2 public `SECURITY DEFINER` storefront RPCs executable by `anon`: `pos_get_public_storefront(text)` and `pos_list_public_storefronts()`. Public access may be intentional for the storefront, but their return payload, search_path, grants, and publication rules must be explicitly reviewed.
- 46 authenticated-executable `SECURITY DEFINER` functions. This is not proof that all 46 are exploitable; each function needs a grant + caller authorization + tenant-scope + search_path review. Blanket revocation could break legitimate workflows; blanket retention is also unacceptable.

The advisor result is a review queue, not an instruction to apply blanket privilege changes. The current issue feed also reports 8 RLS policies with per-row Auth initialization-plan overhead, 3 unindexed foreign keys, and leaked-password protection disabled in Auth. These are separate performance/configuration work items; none justifies changing OAuth configuration or applying unreviewed blanket DDL.

## Reset gate — NOT CLEARED

Do not truncate/delete Auth or business data yet. Before reset:
1. Extract a complete schema snapshot from the live database: schemas, extensions, types, tables, columns, defaults, constraints, indexes, sequences, views/materialized views, functions and exact definitions, triggers, RLS flags/policies, grants/default privileges, publications, Storage buckets/policies, and relevant Auth configuration metadata (never export secrets).
2. Reconcile all remote migration entries against exact local SQL and identify local-only migrations. Preserve current migration history; do not rewrite applied history as a shortcut.
3. Produce a clean, reproducible baseline in a disposable Supabase project or isolated database, then replay all post-baseline migrations and run schema/security checks.
4. Review and test the account-level schema/RPC/RLS design before the production test-project reset.
5. Preserve Supabase project configuration and Google OAuth provider configuration. Reset test Auth users and business rows only after the above gates pass.
6. Re-provision Founder through a server-controlled procedure using the intended Auth identity; never infer Founder from a client-supplied email or user metadata.

## Immediate implementation sequence

1. Finish schema extraction and migration reconciliation.
2. Add account tables, account memberships, account entitlements/licence quota, organization-to-account FK, and transactional organization-creation RPC in a reviewed additive migration.
3. Add account-scope authorization helpers and RLS for account admins while keeping Founder isolated.
4. Migrate identity columns and all references from `firebase_uid` to `auth.uid()` / Supabase UUID, with compatibility only where explicitly required.
5. Update AuthGate, organization selection, account-admin UI, and tests.
6. Run cross-tenant negative tests, rollback tests, Supabase advisors, CI, and only then reset the disposable test data.

## CI observation

CI run `49162023228` for HEAD `c308b9c603d748153dfe529bb7dc861d222ab8d2` subsequently completed with `success`. The documentation commit `deef36c3981886cb2514cfa8fd3f4c6ef4bfaee4` triggered CI run `49163091525`; its status was still `in_progress` at the last check. No green result is claimed for the documentation commit until that run completes.
