ALTER TABLE automation_mail_outbox ADD COLUMN ticket_id uuid REFERENCES tickets(id) ON DELETE CASCADE;
