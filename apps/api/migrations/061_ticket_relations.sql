CREATE TABLE ticket_relations (
  ticket_a_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  ticket_b_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_a_id, ticket_b_id),
  CHECK (ticket_a_id < ticket_b_id)
);
CREATE INDEX ticket_relations_b_idx ON ticket_relations (ticket_b_id);
