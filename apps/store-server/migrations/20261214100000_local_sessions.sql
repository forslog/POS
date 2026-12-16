-- Durable local POS sessions. A session authenticates an identity only;
-- it does not grant tenant/store permissions by itself.
CREATE TABLE IF NOT EXISTS pos_local_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS pos_local_sessions_user_active_idx
    ON pos_local_sessions(user_id, expires_at)
    WHERE revoked_at IS NULL;

GRANT SELECT, INSERT, UPDATE ON pos_local_sessions TO pos_app;
