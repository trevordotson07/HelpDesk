ALTER TABLE tickets ADD COLUMN merged_into_ticket_id uuid REFERENCES tickets(id) ON DELETE RESTRICT;
CREATE INDEX tickets_merged_into_idx ON tickets (merged_into_ticket_id) WHERE merged_into_ticket_id IS NOT NULL;
ALTER TABLE ticket_comments ADD COLUMN origin_ticket_number bigint;
ALTER TABLE ticket_attachments ADD COLUMN origin_ticket_number bigint;
ALTER TABLE ticket_activity ADD COLUMN origin_ticket_number bigint;

CREATE FUNCTION reject_merged_ticket_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ticket_key uuid;
BEGIN
  IF TG_TABLE_NAME = 'tickets' THEN
    IF OLD.merged_into_ticket_id IS NOT NULL THEN RAISE EXCEPTION 'Merged tickets are read-only'; END IF;
  ELSE
    ticket_key := NEW.ticket_id;
    IF EXISTS (SELECT 1 FROM tickets WHERE id = ticket_key AND merged_into_ticket_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Merged tickets are read-only';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER tickets_reject_merged_write BEFORE UPDATE ON tickets
FOR EACH ROW EXECUTE FUNCTION reject_merged_ticket_write();
CREATE TRIGGER ticket_comments_reject_merged_write BEFORE INSERT OR UPDATE ON ticket_comments
FOR EACH ROW EXECUTE FUNCTION reject_merged_ticket_write();
CREATE TRIGGER ticket_attachments_reject_merged_write BEFORE INSERT OR UPDATE ON ticket_attachments
FOR EACH ROW EXECUTE FUNCTION reject_merged_ticket_write();
CREATE TRIGGER ticket_activity_reject_merged_write BEFORE INSERT OR UPDATE ON ticket_activity
FOR EACH ROW EXECUTE FUNCTION reject_merged_ticket_write();
CREATE TRIGGER ticket_followers_reject_merged_write BEFORE INSERT OR UPDATE ON ticket_followers
FOR EACH ROW EXECUTE FUNCTION reject_merged_ticket_write();
CREATE TRIGGER ticket_co_assignees_reject_merged_write BEFORE INSERT OR UPDATE ON ticket_co_assignees
FOR EACH ROW EXECUTE FUNCTION reject_merged_ticket_write();
