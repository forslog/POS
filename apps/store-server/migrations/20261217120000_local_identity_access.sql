-- Local-first identity, organization/store memberships and revocable sessions.
-- Applied by the migration owner, never by the POS runtime account.
CREATE TABLE IF NOT EXISTS pos_local_users (
  id UUID PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','disabled')),
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  suspended_at TIMESTAMPTZ,
  cloud_provider TEXT,
  cloud_subject TEXT,
  cloud_linked_at TIMESTAMPTZ,
  CHECK ((cloud_provider IS NULL AND cloud_subject IS NULL AND cloud_linked_at IS NULL)
      OR (cloud_provider IS NOT NULL AND cloud_subject IS NOT NULL AND cloud_linked_at IS NOT NULL)),
  UNIQUE (cloud_provider, cloud_subject)
);
CREATE TABLE IF NOT EXISTS pos_local_organizations (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pos_local_stores (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);
CREATE TABLE IF NOT EXISTS pos_local_memberships (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES pos_local_users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES pos_local_organizations(id) ON DELETE CASCADE,
  store_id UUID,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','manager','cashier','courier')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, store_id) REFERENCES pos_local_stores(organization_id, id),
  UNIQUE (user_id, organization_id, store_id)
);
CREATE INDEX IF NOT EXISTS pos_local_memberships_user_idx ON pos_local_memberships(user_id);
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
CREATE INDEX IF NOT EXISTS pos_local_sessions_user_active_idx
 ON pos_local_sessions(user_id, expires_at) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS pos_local_password_resets (
 id UUID PRIMARY KEY,
 user_id UUID NOT NULL REFERENCES pos_local_users(id) ON DELETE CASCADE,
 token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
 expires_at TIMESTAMPTZ NOT NULL,
 consumed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pos_local_password_resets_user_idx ON pos_local_password_resets(user_id);
CREATE TABLE IF NOT EXISTS pos_local_audit_events (
 id BIGSERIAL PRIMARY KEY,
 actor_user_id UUID,
 subject_user_id UUID,
 action TEXT NOT NULL,
 details JSONB NOT NULL DEFAULT '{}'::jsonb,
 occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON pos_local_users, pos_local_organizations, pos_local_stores,
 pos_local_memberships, pos_local_sessions, pos_local_password_resets, pos_local_audit_events TO pos_app;
GRANT USAGE, SELECT ON SEQUENCE pos_local_audit_events_id_seq TO pos_app;
