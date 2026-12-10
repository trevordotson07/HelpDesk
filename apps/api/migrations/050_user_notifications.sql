ALTER TABLE users ADD COLUMN email_notifications boolean NOT NULL DEFAULT true, ADD COLUMN in_app_notifications boolean NOT NULL DEFAULT true;
CREATE TABLE notification_reads(user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, activity_id bigint NOT NULL REFERENCES ticket_activity(id) ON DELETE CASCADE, read_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,activity_id));
