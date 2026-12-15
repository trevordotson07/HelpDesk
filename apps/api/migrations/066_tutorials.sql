CREATE TABLE user_tutorial_progress (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guide text NOT NULL CHECK (guide IN ('requester','agent','admin')),
  version integer NOT NULL CHECK (version > 0),
  outcome text NOT NULL CHECK (outcome IN ('dismissed','completed')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,guide,version)
);
