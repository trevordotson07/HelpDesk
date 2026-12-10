ALTER TABLE automation_rules ADD COLUMN trigger_key text NOT NULL DEFAULT 'created' CHECK(trigger_key IN ('created','overdue','reminder'));
ALTER TABLE automation_rules ADD COLUMN after_hours integer NOT NULL DEFAULT 24 CHECK(after_hours BETWEEN 1 AND 8760);
CREATE TABLE automation_runs(rule_id uuid REFERENCES automation_rules(id) ON DELETE CASCADE,ticket_id uuid REFERENCES tickets(id) ON DELETE CASCADE,ran_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(rule_id,ticket_id));
