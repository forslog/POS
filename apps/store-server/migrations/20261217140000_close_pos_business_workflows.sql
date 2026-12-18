-- Close remaining local POS business workflows:
-- 1. Returns creation idempotency + updated_at tracking
-- 2. Store receipt/fiscal settings per store
-- 3. Append-only register petty cash movements (pay_in / pay_out)

ALTER TABLE pos_local_returns
    ADD COLUMN IF NOT EXISTS create_idempotency_key TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_local_returns_create_idempotency
    ON pos_local_returns (organization_id, create_idempotency_key)
    WHERE create_idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS pos_local_store_settings (
    organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
    store_id UUID NOT NULL,
    receipt_header TEXT NOT NULL DEFAULT '',
    receipt_footer TEXT NOT NULL DEFAULT 'Merci de votre visite !',
    nif TEXT,
    rc TEXT,
    nis TEXT,
    art TEXT,
    phone TEXT,
    address TEXT,
    default_tax_bps BIGINT NOT NULL DEFAULT 1900 CHECK (default_tax_bps >= 0 AND default_tax_bps <= 10000),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, store_id),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id) ON DELETE CASCADE
);

INSERT INTO pos_local_store_settings (organization_id, store_id)
SELECT organization_id, id
FROM pos_local_stores
ON CONFLICT (organization_id, store_id) DO NOTHING;

GRANT SELECT, INSERT, UPDATE ON pos_local_store_settings TO pos_app;

-- Required by the tenant/store/register composite foreign key below.
-- The register UUID is globally unique, so this index is non-ambiguous and
-- preserves the organization/store ownership invariant for composite references.
CREATE UNIQUE INDEX IF NOT EXISTS pos_local_registers_org_store_id_uniq
    ON pos_local_registers (organization_id, store_id, id);

CREATE TABLE IF NOT EXISTS pos_local_register_cash_movements (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
    store_id UUID NOT NULL,
    register_id UUID NOT NULL,
    session_id UUID NOT NULL,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('pay_in', 'pay_out')),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    reason TEXT NOT NULL DEFAULT '',
    actor_user_id UUID NOT NULL,
    actor_uid TEXT NOT NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 4 AND 200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, idempotency_key),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, store_id, register_id)
        REFERENCES pos_local_registers(organization_id, store_id, id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, session_id)
        REFERENCES pos_local_register_sessions(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pos_local_register_cash_movements_session
    ON pos_local_register_cash_movements (organization_id, session_id, created_at);

DROP TRIGGER IF EXISTS trg_pos_local_register_cash_movements_immutable ON pos_local_register_cash_movements;
CREATE TRIGGER trg_pos_local_register_cash_movements_immutable
    BEFORE UPDATE OR DELETE ON pos_local_register_cash_movements
    FOR EACH ROW EXECUTE FUNCTION pos_reject_immutable_mutation();

GRANT SELECT, INSERT ON pos_local_register_cash_movements TO pos_app;
