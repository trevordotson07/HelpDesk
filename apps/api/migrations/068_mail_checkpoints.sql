CREATE TABLE inbound_mail_checkpoints (
  mailbox_key text PRIMARY KEY,
  cursor text NOT NULL,
  validity text,
  initial_since timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
