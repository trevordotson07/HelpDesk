CREATE TABLE inbound_mail_quarantine (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_key text NOT NULL UNIQUE,
  from_address text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  linked_ticket_id uuid REFERENCES tickets(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX inbound_mail_quarantine_status_idx ON inbound_mail_quarantine(status, received_at DESC);
CREATE TABLE inbound_mail_poll_state (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  provider text NOT NULL,
  status text NOT NULL CHECK (status IN ('ok','failed')),
  checked_at timestamptz NOT NULL DEFAULT now(),
  message text
);
