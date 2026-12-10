ALTER TABLE equipment_catalog ADD COLUMN approval_requester_ids uuid[] NOT NULL DEFAULT '{}';
