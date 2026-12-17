-- Local-first identity, organization/store memberships, password resets,
-- revocable opaque sessions, and local identity audit log.
-- Applied by the migration owner, never by the POS runtime account (pos_app).

CREATE TABLE IF NOT EXISTS pos_local_organizations (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pos_local_stores (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, id)
);

CREATE TABLE IF NOT EXISTS pos_local_users (
    id UUID PRIMARY KEY,
    username TEXT NOT NULL UNIQUE CHECK (username = lower(trim(username)) AND length(username) BETWEEN 3 AND 80),
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'disabled')),
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    suspended_at TIMESTAMPTZ,
    disabled_at TIMESTAMPTZ,
    cloud_provider TEXT CHECK (cloud_provider IS NULL OR cloud_provider IN ('google', 'supabase_email')),
    cloud_subject TEXT,
    cloud_linked_at TIMESTAMPTZ,
    CHECK (
        (cloud_provider IS NULL AND cloud_subject IS NULL AND cloud_linked_at IS NULL)
        OR (
            cloud_provider IS NOT NULL
            AND cloud_subject IS NOT NULL
            AND length(trim(cloud_subject)) > 0
            AND cloud_linked_at IS NOT NULL
        )
    ),
    UNIQUE (cloud_provider, cloud_subject)
);

CREATE TABLE IF NOT EXISTS pos_local_memberships (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES pos_local_users(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
    store_id UUID,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'cashier', 'courier')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (role IN ('owner', 'admin') OR store_id IS NOT NULL),
    FOREIGN KEY (organization_id, store_id) REFERENCES pos_local_stores(organization_id, id) ON DELETE CASCADE
);

-- Enforce uniqueness for both organization-wide (store_id IS NULL) and store-scoped memberships.
CREATE UNIQUE INDEX IF NOT EXISTS pos_local_memberships_org_wide_uniq
    ON pos_local_memberships(user_id, organization_id)
    WHERE store_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS pos_local_memberships_store_uniq
    ON pos_local_memberships(user_id, organization_id, store_id)
    WHERE store_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS pos_local_memberships_user_idx
    ON pos_local_memberships(user_id)
    WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS pos_local_memberships_org_idx
    ON pos_local_memberships(organization_id)
    WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS pos_local_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES pos_local_users(id) ON DELETE CASCADE,
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);

-- Attach user foreign key when 20261214100000_local_sessions.sql created pos_local_sessions first.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'pos_local_sessions_user_id_fkey'
    ) THEN
        ALTER TABLE pos_local_sessions
            ADD CONSTRAINT pos_local_sessions_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES pos_local_users(id) ON DELETE CASCADE;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS pos_local_sessions_user_active_idx
    ON pos_local_sessions(user_id, expires_at)
    WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS pos_local_password_resets (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES pos_local_users(id) ON DELETE CASCADE,
    issued_by_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS pos_local_password_resets_user_idx
    ON pos_local_password_resets(user_id)
    WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS pos_local_audit_events (
    id BIGSERIAL PRIMARY KEY,
    organization_id UUID REFERENCES pos_local_organizations(id) ON DELETE SET NULL,
    actor_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    subject_user_id UUID REFERENCES pos_local_users(id) ON DELETE SET NULL,
    action TEXT NOT NULL CHECK (length(trim(action)) > 0),
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pos_local_audit_events_org_idx
    ON pos_local_audit_events(organization_id, id DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON
    pos_local_organizations,
    pos_local_stores,
    pos_local_users,
    pos_local_memberships,
    pos_local_sessions,
    pos_local_password_resets
    TO pos_app;

GRANT SELECT, INSERT ON pos_local_audit_events TO pos_app;
GRANT USAGE, SELECT ON SEQUENCE pos_local_audit_events_id_seq TO pos_app;
