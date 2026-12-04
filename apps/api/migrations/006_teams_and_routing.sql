ALTER TABLE teams ADD COLUMN is_active boolean NOT NULL DEFAULT true;
CREATE UNIQUE INDEX teams_name_ci_idx ON teams (lower(name));

UPDATE roles
SET permissions = permissions || '["admin.teams"]'::jsonb
WHERE key = 'admin'
  AND jsonb_typeof(permissions) = 'array'
  AND NOT (permissions ? 'admin.teams');
