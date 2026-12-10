ALTER TABLE equipment_catalog
  ADD COLUMN request_category_key text NOT NULL DEFAULT 'equipment_request'
    REFERENCES ticket_categories(key) ON DELETE RESTRICT;

ALTER TABLE equipment_requests
  ALTER COLUMN item_id DROP NOT NULL;
