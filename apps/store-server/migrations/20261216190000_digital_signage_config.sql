-- Local signage configuration for one store-server installation.
-- The loopback API is protected by POS_LOCAL_ADMIN_TOKEN.
CREATE TABLE IF NOT EXISTS pos_signage_config (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
    config JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO pos_signage_config (singleton, revision, config)
VALUES (TRUE, 0, '{"contract_version":1,"enabled":false,"timezone":"Africa/Algiers","default_playlist_id":null,"displays":[],"campaigns":[],"playlists":[],"media":[]}'::jsonb)
ON CONFLICT (singleton) DO NOTHING;
CREATE TABLE IF NOT EXISTS pos_signage_audit (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    action TEXT NOT NULL CHECK (length(trim(action)) > 0),
    config_revision BIGINT NOT NULL CHECK (config_revision >= 0),
    actor_id TEXT NOT NULL CHECK (length(trim(actor_id)) > 0),
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pos_signage_audit_recent_idx ON pos_signage_audit (id DESC);
GRANT SELECT, UPDATE ON pos_signage_config TO pos_app;
GRANT SELECT, INSERT ON pos_signage_audit TO pos_app;
GRANT USAGE, SELECT ON SEQUENCE pos_signage_audit_id_seq TO pos_app;
