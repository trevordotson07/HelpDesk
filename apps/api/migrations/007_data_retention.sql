ALTER TABLE ticket_attachments
  ALTER COLUMN ticket_id DROP NOT NULL,
  ALTER COLUMN uploaded_by DROP NOT NULL,
  ADD COLUMN retention_started_at timestamptz;

ALTER TABLE ticket_attachments
  DROP CONSTRAINT ticket_attachments_ticket_id_fkey,
  ADD CONSTRAINT ticket_attachments_ticket_id_fkey
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE SET NULL,
  DROP CONSTRAINT ticket_attachments_comment_id_fkey,
  ADD CONSTRAINT ticket_attachments_comment_id_fkey
    FOREIGN KEY (comment_id) REFERENCES ticket_comments(id) ON DELETE SET NULL,
  DROP CONSTRAINT ticket_attachments_uploaded_by_fkey,
  ADD CONSTRAINT ticket_attachments_uploaded_by_fkey
    FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL;

UPDATE ticket_attachments attachment
SET retention_started_at = ticket.closed_at
FROM tickets ticket
JOIN ticket_statuses status ON status.id = ticket.status_id
WHERE attachment.ticket_id = ticket.id
  AND status.state_group = 'closed'
  AND ticket.closed_at IS NOT NULL;

CREATE INDEX ticket_attachments_retention_idx ON ticket_attachments (retention_started_at)
  WHERE retention_started_at IS NOT NULL;
CREATE INDEX tickets_closed_retention_idx ON tickets (closed_at)
  WHERE closed_at IS NOT NULL;

CREATE TABLE admin_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  event_key text NOT NULL,
  entity_type text,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX admin_audit_log_retention_idx ON admin_audit_log (created_at);

CREATE FUNCTION helpdesk_set_attachment_retention_start()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.ticket_id IS NOT NULL AND NEW.retention_started_at IS NULL THEN
    SELECT closed_at INTO NEW.retention_started_at
    FROM tickets
    WHERE id = NEW.ticket_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ticket_attachments_retention_start_before_insert
BEFORE INSERT ON ticket_attachments
FOR EACH ROW EXECUTE FUNCTION helpdesk_set_attachment_retention_start();

CREATE FUNCTION helpdesk_reset_attachment_retention_start()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN
    UPDATE ticket_attachments
    SET retention_started_at = NEW.closed_at
    WHERE ticket_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tickets_reset_attachment_retention_start_after_close
AFTER UPDATE OF closed_at ON tickets
FOR EACH ROW EXECUTE FUNCTION helpdesk_reset_attachment_retention_start();
