CREATE TABLE release_update_state (
  id integer PRIMARY KEY CHECK (id=1),
  automatic boolean NOT NULL DEFAULT true,
  channel text NOT NULL DEFAULT 'stable' CHECK (channel IN ('stable','beta')),
  email_enabled boolean NOT NULL DEFAULT false,
  checked_at timestamptz,
  attempted_at timestamptz,
  next_check_at timestamptz,
  etag text,
  releases jsonb NOT NULL DEFAULT '[]',
  error text
);
INSERT INTO release_update_state(id) VALUES(1);
CREATE TABLE release_update_notifications (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  email_queued boolean NOT NULL DEFAULT false,
  PRIMARY KEY(user_id,version)
);
