-- Persist suspended POS tickets per authenticated cashier and store.
-- Drafts are mutable working state, not fiscal records; finalized sales remain immutable.
CREATE TABLE IF NOT EXISTS pos_local_ticket_drafts (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
    store_id UUID NOT NULL,
    actor_user_id UUID NOT NULL REFERENCES pos_local_users(id) ON DELETE CASCADE,
    label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 160),
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, store_id)
        REFERENCES pos_local_stores(organization_id, id) ON DELETE CASCADE,
    UNIQUE (organization_id, store_id, actor_user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pos_local_ticket_drafts_owner
    ON pos_local_ticket_drafts (organization_id, store_id, actor_user_id, updated_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON pos_local_ticket_drafts TO pos_app;
