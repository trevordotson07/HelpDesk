CREATE TABLE saved_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(80) NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 10000),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX saved_replies_name_ci_idx ON saved_replies (lower(name));

UPDATE roles
SET permissions = permissions || '["admin.saved_replies"]'::jsonb
WHERE key = 'admin'
  AND jsonb_typeof(permissions) = 'array'
  AND NOT (permissions ? 'admin.saved_replies');
