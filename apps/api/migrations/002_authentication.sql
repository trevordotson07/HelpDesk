ALTER TABLE organizations
  ADD COLUMN setup_completed boolean NOT NULL DEFAULT false;

UPDATE organizations
SET setup_completed = EXISTS (SELECT 1 FROM users)
WHERE id = 1;

ALTER TABLE users
  ADD COLUMN email_verified boolean NOT NULL DEFAULT false;

CREATE TABLE user_sessions (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  last_active_at timestamptz NOT NULL,
  mfa text CHECK (mfa IN ('pending', 'verified')),
  metadata jsonb
);

CREATE INDEX user_sessions_user_id_idx ON user_sessions (user_id);
CREATE INDEX user_sessions_expires_at_idx ON user_sessions (expires_at);
