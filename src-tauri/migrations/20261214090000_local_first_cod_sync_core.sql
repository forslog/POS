-- Local-first transactional foundation.
-- This migration is applied by the embedded PostgreSQL owner role.
CREATE TABLE IF NOT EXISTS pos_tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    currency CHAR(3) NOT NULL DEFAULT 'DZD' CHECK (currency ~ '^[A-Z]{3}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pos_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES pos_tenants(id),
    tracking_code TEXT NOT NULL,
    order_reference TEXT,
    status TEXT NOT NULL DEFAULT 'confirmed'
        CHECK (status IN ('confirmed','preparing','driver_assigned','picked_up','in_transit','out_for_delivery','delivered','returned','cancelled')),
    payment_method TEXT NOT NULL DEFAULT 'cod' CHECK (payment_method = 'cod'),
    cod_due NUMERIC(18,2) NOT NULL CHECK (cod_due >= 0),
    currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, tracking_code),
    UNIQUE (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS pos_cod_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    delivery_id UUID NOT NULL,
    idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 8 AND 200),
    amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
    currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    method TEXT NOT NULL CHECK (method IN ('cash','card','transfer','other')),
    reference TEXT,
    collected_by TEXT NOT NULL CHECK (length(trim(collected_by)) > 0),
    collected_at TIMESTAMPTZ NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, delivery_id) REFERENCES pos_deliveries(tenant_id, id),
    UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS pos_cod_payments_delivery_idx
    ON pos_cod_payments(tenant_id, delivery_id, collected_at);

CREATE TABLE IF NOT EXISTS pos_delivery_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    delivery_id UUID NOT NULL,
    event_type TEXT NOT NULL CHECK (length(trim(event_type)) > 0),
    event_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    actor_id TEXT NOT NULL CHECK (length(trim(actor_id)) > 0),
    occurred_at TIMESTAMPTZ NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, delivery_id) REFERENCES pos_deliveries(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS pos_delivery_events_timeline_idx
    ON pos_delivery_events(tenant_id, delivery_id, occurred_at, recorded_at);

CREATE TABLE IF NOT EXISTS pos_outbox_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES pos_tenants(id),
    aggregate_type TEXT NOT NULL,
    aggregate_id UUID NOT NULL,
    event_type TEXT NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version > 0),
    payload JSONB NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    state TEXT NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending','in_flight','acked','conflict','dead_letter')),
    last_error TEXT,
    UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS pos_outbox_pending_idx
    ON pos_outbox_events(available_at, occurred_at)
    WHERE state IN ('pending','conflict');

CREATE TABLE IF NOT EXISTS pos_inbox_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES pos_tenants(id),
    source_event_id UUID NOT NULL,
    source TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ,
    processing_error TEXT,
    UNIQUE (tenant_id, source, source_event_id)
);

CREATE TABLE IF NOT EXISTS pos_audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES pos_tenants(id),
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id UUID,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Explicit least-privilege grants for the local business API. The API binds tenant
-- identifiers from an authenticated local session; clients never connect to PostgreSQL.
GRANT SELECT ON pos_tenants TO pos_app;
GRANT SELECT, UPDATE ON pos_deliveries TO pos_app;
GRANT SELECT, INSERT ON pos_cod_payments TO pos_app;
GRANT SELECT, INSERT ON pos_delivery_events TO pos_app;
GRANT SELECT, INSERT, UPDATE ON pos_outbox_events TO pos_app;
GRANT SELECT, INSERT, UPDATE ON pos_inbox_events TO pos_app;
GRANT SELECT, INSERT ON pos_audit_events TO pos_app;
