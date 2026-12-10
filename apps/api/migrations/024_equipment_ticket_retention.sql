ALTER TABLE equipment_requests DROP CONSTRAINT equipment_requests_ticket_id_fkey;
ALTER TABLE equipment_requests ADD CONSTRAINT equipment_requests_ticket_id_fkey
  FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE;
