CREATE TABLE directory_accounts (
 directory_id text PRIMARY KEY,
 user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 synced_at timestamptz NOT NULL DEFAULT now()
);
