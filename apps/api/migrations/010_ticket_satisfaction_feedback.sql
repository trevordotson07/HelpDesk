CREATE TABLE ticket_satisfaction_feedback (
  ticket_id uuid PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR length(comment) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ticket_satisfaction_feedback_created_idx
  ON ticket_satisfaction_feedback (created_at DESC);
