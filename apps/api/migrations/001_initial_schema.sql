CREATE TABLE organizations (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name text NOT NULL DEFAULT 'HelpDesk Organization',
  logo_url text,
  brand_color text,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO organizations (id, name) VALUES (1, 'HelpDesk Organization')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX teams_single_default_idx ON teams (is_default) WHERE is_default;
INSERT INTO teams (key, name, is_default) VALUES ('it-support', 'IT Support', true)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO roles (key, name, is_system, permissions) VALUES
  ('requester', 'Requester', true, '{"tickets":["create","view_own"],"comments":["reply"]}'::jsonb),
  ('agent', 'Agent', true, '{"tickets":["view_team","claim","assign","edit","resolve"],"comments":["reply","internal_note"]}'::jsonb),
  ('admin', 'Admin', true, '{"all":["*"]}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text NOT NULL,
  password_hash text,
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE UNIQUE INDEX users_email_ci_idx ON users (lower(email));

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE team_memberships (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, team_id)
);

CREATE TABLE ticket_priorities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  color text NOT NULL DEFAULT '#718096',
  sort_order smallint NOT NULL DEFAULT 0,
  weight smallint NOT NULL DEFAULT 0,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX ticket_priorities_single_default_idx ON ticket_priorities (is_default) WHERE is_default;
INSERT INTO ticket_priorities (key, name, color, sort_order, weight, is_default) VALUES
  ('low', 'Low', '#8b78bd', 1, 1, false),
  ('normal', 'Normal', '#5796bf', 2, 2, true),
  ('high', 'High', '#d69b49', 3, 3, false),
  ('urgent', 'Urgent', '#d66a66', 4, 4, false)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE ticket_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  color text NOT NULL DEFAULT '#718096',
  state_group text NOT NULL CHECK (state_group IN ('new', 'active', 'waiting', 'resolved', 'closed', 'cancelled')),
  sort_order smallint NOT NULL DEFAULT 0,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX ticket_statuses_single_default_idx ON ticket_statuses (is_default) WHERE is_default;
INSERT INTO ticket_statuses (key, name, state_group, sort_order, is_default) VALUES
  ('new', 'New', 'new', 1, true),
  ('in_progress', 'In progress', 'active', 2, false),
  ('waiting_on_requester', 'Waiting on requester', 'waiting', 3, false),
  ('resolved', 'Resolved', 'resolved', 4, false),
  ('closed', 'Closed', 'closed', 5, false),
  ('cancelled', 'Cancelled', 'cancelled', 6, false)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE ticket_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  default_team_id uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  form_definition jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  sort_order smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO ticket_categories (key, name, default_team_id, sort_order)
SELECT seed.key, seed.name, teams.id, seed.sort_order
FROM (VALUES
  ('report_issue', 'Report an issue', 1),
  ('software_access', 'Software & access', 2),
  ('equipment_request', 'Equipment request', 3),
  ('general_help', 'General help', 4)
) AS seed(key, name, sort_order)
CROSS JOIN teams
WHERE teams.key = 'it-support'
ON CONFLICT (key) DO NOTHING;

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  title text NOT NULL,
  description text NOT NULL,
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES ticket_categories(id) ON DELETE RESTRICT,
  priority_id uuid NOT NULL REFERENCES ticket_priorities(id) ON DELETE RESTRICT,
  status_id uuid NOT NULL REFERENCES ticket_statuses(id) ON DELETE RESTRICT,
  routed_team_id uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  primary_assignee_id uuid REFERENCES users(id) ON DELETE SET NULL,
  custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  resolved_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX tickets_requester_updated_idx ON tickets (requester_id, updated_at DESC);
CREATE INDEX tickets_team_status_updated_idx ON tickets (routed_team_id, status_id, updated_at DESC);
CREATE INDEX tickets_primary_assignee_updated_idx ON tickets (primary_assignee_id, updated_at DESC);

CREATE TABLE ticket_co_assignees (
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_id, user_id)
);

CREATE TABLE ticket_followers (
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_level text NOT NULL DEFAULT 'view_only' CHECK (access_level IN ('view_only', 'contributor')),
  added_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_id, user_id)
);

CREATE TABLE ticket_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body text NOT NULL,
  is_internal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ticket_comments_timeline_idx ON ticket_comments (ticket_id, created_at);

CREATE TABLE ticket_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  comment_id uuid REFERENCES ticket_comments(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  storage_key text NOT NULL UNIQUE,
  original_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ticket_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  event_key text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  visible_to_requester boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ticket_activity_timeline_idx ON ticket_activity (ticket_id, created_at);
