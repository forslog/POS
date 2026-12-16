# Populate — staging browser acceptance runbook

Status: **blocked until an isolated staging tenant is provisioned**  
Last reviewed: 2026-12-16  
Target branch: `main`

## Why this runbook is gated

The connected Supabase project currently exposes a single organization/storefront. That organization has its public storefront enabled, demo checkout enabled, one active Populate batch with existing demo orders (including completed/delivered orders), one warehouse, and one delivery zone. It is not a disposable test tenant.

Do not use this organization for destructive acceptance testing. Do not clean its active batch, delete or reset its demo orders, or toggle its public storefront / demo-checkout flags as a shortcut.

## Required staging prerequisites

Provision a separate, non-production Supabase project or otherwise demonstrably isolated tenant with:

- A dedicated organization and store, not shared with production users or customers.
- One warehouse and one delivery zone configured for the test address.
- A staging Owner/Admin account and a separate staging customer account.
- A public storefront URL that is not linked from production.
- Demo checkout enabled only in this staging environment.
- No production payment provider credentials or live payment methods.
- A documented way to reset the staging tenant after acceptance.

Use existing project-level secrets/variables for staging configuration. Never commit service-role keys, access tokens, passwords, customer data, or environment files.

## Browser acceptance sequence

Run in a clean browser profile with the staging Owner/Admin account:

1. Sign in and verify the organization/store identity is the staging tenant.
2. Open Populate and generate one small demo dataset with a unique batch key.
3. Verify the batch is active and generation is idempotent when the same key is submitted again.
4. Open the staging public storefront and verify only the staging catalog is visible.
5. Add a demo product to the cart and complete the dedicated demo COD checkout using the staging customer account.
6. Verify the resulting order is marked as demo and is linked to the generated batch.
7. Verify the order is visible to the staging Owner/Admin and not visible to a different tenant.
8. Run the supported cleanup for the staging batch.
9. Verify the batch is cleaned, its demo catalog is no longer publicly purchasable, and retained audit/ledger history follows the documented cleanup policy.
10. Re-run the relevant Populate and demo-checkout SQL regression tests.

## Acceptance evidence

Attach to the release/worklog record:

- Staging project/tenant identifier (never credentials).
- Commit SHA and CI run URL.
- Screenshots or a redacted screen recording for generation, storefront, checkout, order detail, and cleanup.
- Batch ID and demo order ID.
- Before/after counts proving cleanup affected only the staging batch.
- Confirmation that the production storefront flags and production orders were unchanged.

## Stop conditions

Stop without cleanup if the order has progressed into fulfillment, a COD collection has been recorded, the tenant identity is ambiguous, or any production data appears. Investigate with read-only queries first. Never force-delete business history to make the test pass.

## Current gate

The backend SQL and dedicated demo-checkout RPC boundary tests have passed on the connected database using rollback-only test scripts. The browser acceptance sequence above remains **not executed** because no isolated staging tenant and dedicated staging identities are available in the connected environment. This is a real external prerequisite, not a code test that can safely be simulated against the published production store.
