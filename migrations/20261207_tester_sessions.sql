BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'smartoffer_sessions') THEN
    CREATE ROLE smartoffer_sessions LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS smartoffer_auth;
REVOKE ALL ON SCHEMA smartoffer_auth FROM PUBLIC, smartoffer_search, smartoffer_authenticator;
GRANT USAGE ON SCHEMA smartoffer_auth TO smartoffer_sessions;

CREATE TABLE IF NOT EXISTS smartoffer_auth.accounts (
  username text PRIMARY KEY CHECK (username ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  password_hash text NOT NULL CHECK (password_hash ~ '^[a-f0-9]{32}:[a-f0-9]{64}$'),
  active boolean NOT NULL DEFAULT true
);
ALTER TABLE smartoffer_auth.accounts ADD COLUMN IF NOT EXISTS local_only boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS smartoffer_auth.sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  username text NOT NULL REFERENCES smartoffer_auth.accounts ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiration ON smartoffer_auth.sessions (expires_at);
CREATE TABLE IF NOT EXISTS smartoffer_auth.conversations (
  username text PRIMARY KEY REFERENCES smartoffer_auth.accounts ON DELETE CASCADE,
  state jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(state) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  lease_until timestamptz
);
CREATE TABLE IF NOT EXISTS smartoffer_auth.request_limits (
  scope text PRIMARY KEY,
  bucket bigint NOT NULL,
  hits integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON ALL TABLES IN SCHEMA smartoffer_auth FROM PUBLIC, smartoffer_search, smartoffer_authenticator;
GRANT SELECT ON smartoffer_auth.accounts TO smartoffer_sessions;
GRANT SELECT, INSERT, DELETE ON smartoffer_auth.sessions TO smartoffer_sessions;
GRANT SELECT, INSERT, UPDATE, DELETE ON smartoffer_auth.conversations TO smartoffer_sessions;
GRANT SELECT, INSERT, UPDATE, DELETE ON smartoffer_auth.request_limits TO smartoffer_sessions;
ALTER ROLE smartoffer_sessions SET statement_timeout = '2s';
ALTER ROLE smartoffer_sessions SET lock_timeout = '1s';

COMMIT;
