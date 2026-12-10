ALTER TABLE equipment_requests ADD COLUMN item_name text;
UPDATE equipment_requests r SET item_name = c.name FROM equipment_catalog c WHERE c.id = r.item_id;
ALTER TABLE equipment_requests ALTER COLUMN item_name SET NOT NULL;
