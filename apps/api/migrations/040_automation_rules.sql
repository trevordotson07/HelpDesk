CREATE TABLE automation_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 category_key text, priority_key text, target_priority_key text, target_team_id uuid REFERENCES teams(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
