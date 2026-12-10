CREATE TABLE user_external_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  issuer text NOT NULL,
  subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, issuer, subject),
  UNIQUE (user_id, provider)
);

CREATE INDEX user_external_identities_user_idx ON user_external_identities (user_id);

CREATE TABLE oidc_transactions (
  state text PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  nonce text,
  code_verifier text NOT NULL,
  redirect_to text,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  link_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  link_session_id text,
  CHECK ((link_user_id IS NULL) = (link_session_id IS NULL))
);

CREATE INDEX oidc_transactions_expiry_idx ON oidc_transactions (expires_at);
