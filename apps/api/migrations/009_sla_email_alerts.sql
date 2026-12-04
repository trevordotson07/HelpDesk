CREATE TABLE ticket_sla_alerts (
  ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('response', 'resolution')),
  alert_type text NOT NULL CHECK (alert_type IN ('at_risk', 'breached')),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  PRIMARY KEY (ticket_id, target_type, alert_type)
);

CREATE INDEX ticket_sla_alerts_pending_idx ON ticket_sla_alerts (claimed_at)
WHERE sent_at IS NULL;
