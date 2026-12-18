-- Durable, fenced outbox claims. Expired in-flight claims are replayable only when remote consumers deduplicate by immutable event id.
ALTER TABLE pos_outbox_events
    ADD COLUMN IF NOT EXISTS claim_token UUID,
    ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS remote_receipt_id TEXT,
    ADD COLUMN IF NOT EXISTS acked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS pos_outbox_claimable_idx
    ON pos_outbox_events (tenant_id, available_at, occurred_at)
    WHERE state IN ('pending', 'in_flight');
