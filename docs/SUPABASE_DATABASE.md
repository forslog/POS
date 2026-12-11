# Supabase — POS database and Storage

Project Supabase: `mevzxtxsctuxmogywwyw`  
Organization: `POS Plomberie`  
Region: `eu-west-1`

The database was provisioned from the POS multi-store / e-commerce data model. No organization, store, product, sale, customer, or demo row was seeded.

## Database domains

- Organization and access: `organizations`, `organization_members`, `stores`, `warehouses`, `registers`, `devices`, `roles`, `permissions`, `role_permissions`, `member_store_scopes`, subscriptions and quotas.
- Catalog: products, variants, barcodes, categories, brands, taxes, prices, promotions and product images.
- Inventory and procurement: warehouse stock projections, append-only stock movements, reservations, transfers, counts, suppliers, purchase orders and receipts.
- POS: register sessions, sales, sale lines, payments, refunds, cash movements, receipts and applied discounts.
- E-commerce: carts, addresses, web orders, order lines, status history, coupons, shipping methods, delivery zones and COD collections.
- Operations: media metadata, sync devices/cursors, idempotency receipts, audit logs, cloud outbox and conflict tracking.

Financial values use integer minor units with an explicit currency. Quantities use `numeric(18,4)`. Business tables are tenant-scoped with `organization_id`; relational foreign keys include the tenant key where applicable. Stock balances are projections; the stock movement journal is the auditable source. `updated_at` is maintained by database triggers. Finalized sales and sale lines are immutable, and payment/refund/cash/stock/audit ledgers reject UPDATE and DELETE; corrections must be compensating operations.

## RLS and roles

RLS is enabled on all public tables. Firebase UID is stored as `text` and compared with the JWT `sub` claim. Do not use `auth.uid()` for Firebase UIDs because it casts the subject to UUID.

The private helper functions enforce organization membership and store scope. Owners and admins have organization-wide access; managers, cashiers and couriers are scoped through `member_store_scopes`. The cloud outbox, idempotency receipts, sync cursors and schema version table are server-owned and have no client RLS policies (default deny). The bootstrap RPC is executable only by `service_role`.

The storefront is exposed through `storefront_products`, a security-invoker view that omits internal cost, margin and metadata columns. Public access to underlying catalog columns is limited and filtered by RLS.

**Integration blocker — authentication provider mismatch:** the current `main` branch AuthGate and Express middleware were changed to validate Supabase Auth access tokens, while the POS specification and this database use Firebase Authentication JWTs. Their `sub` values and session lifecycle are not interchangeable. Do not enable production data access until the application is switched back to Firebase token validation and passes the Firebase ID token to Supabase, or the architecture decision is explicitly changed across the app, API and RLS. The intended specification path is Firebase Third-Party Auth with `role: authenticated`.

## Storage buckets

| Bucket | Visibility | Max file size | Purpose |
|---|---:|---:|---|
| `product-images` | Public read | 10 MiB | Product photos for POS and storefront |
| `organization-assets` | Private | 10 MiB | Logos and organization media |
| `receipts` | Private | 20 MiB | PDF/image receipts |
| `documents` | Private | 25 MiB | Business documents |
| `imports-exports` | Private | 100 MiB | CSV/XLSX/PDF/ZIP import and export files |

Use an object path beginning with the organization UUID, for example:
`<organization_id>/<entity_type>/<entity_id>/<filename>`.

Private bucket operations require authenticated membership in that organization. Upload, replace and delete operations have role checks. Product images are public for download, but upload and modification remain restricted to organization managers and above. Never place private documents or receipts in the public bucket.

The `media_assets` table stores metadata only: entity reference, bucket, object path, MIME type, size, dimensions, SHA-256, creator and upload state. File bytes are not stored in PostgreSQL rows.

## Realtime

Postgres Changes publication is enabled for the catalog, stock projection, sales, web orders, order status, stores and categories. Realtime is a notification mechanism, not a durable sync log; clients must recover from durable cursors and server APIs.

## MCP and Agent Skills

The Supabase MCP server endpoint is recorded in the repository `.mcp.json`. ChatGPT's Supabase connector is already connected to the POS Plomberie account in this workspace.

For a local coding agent, run from the repository root:

```bash
npx skills add supabase/agent-skills
```

The Agent Skills installation is optional and is separate from the ChatGPT MCP connection.

## Snapshot and operational constraints

- `supabase/schema_snapshot.sql` is a schema-only restore/reference snapshot generated from the live project; it contains no customer or business records.
- The first real Firebase-authenticated user creates the first organization through the server-only `bootstrap_organization` RPC and receives the Owner role.
- Configure the Firebase Third-Party Auth integration in Supabase Authentication settings, and ensure Firebase tokens contain `role: authenticated`. Until that is configured, RLS requests using Firebase tokens will not work.
- Keep the Supabase service-role key server-side only. Never expose it in Vite variables, client bundles, or source control.
- The legacy project migrations under `supabase/migrations/` predate this live schema. Reconcile them into timestamped migrations before using `supabase db reset` or `supabase db push` from a local CLI checkout. Do not reset the live database.
