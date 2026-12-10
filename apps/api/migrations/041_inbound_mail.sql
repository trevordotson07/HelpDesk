CREATE TABLE inbound_mail_receipts (
 message_id text PRIMARY KEY,
 received_at timestamptz NOT NULL DEFAULT now()
);
