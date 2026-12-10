ALTER TABLE equipment_catalog ADD COLUMN options jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE equipment_requests ADD COLUMN selected_option text NOT NULL DEFAULT '';
