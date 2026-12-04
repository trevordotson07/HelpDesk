CREATE TABLE user_mfa_authenticators (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret text NOT NULL,
  confirmed boolean NOT NULL DEFAULT false,
  pending_secret text,
  last_used_step bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_mfa_recovery_codes (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE user_mfa_failures (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempted_at timestamptz NOT NULL
);

CREATE INDEX user_mfa_failures_user_time_idx ON user_mfa_failures (user_id, attempted_at);
