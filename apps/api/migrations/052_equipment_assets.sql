CREATE TABLE equipment_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_item_id uuid NOT NULL REFERENCES equipment_catalog(id) ON DELETE RESTRICT,
  asset_tag text,
  serial_number text,
  purchase_date date,
  warranty_expires date,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','assigned','repair','retired')),
  assigned_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  assigned_at timestamptz,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX equipment_assets_asset_tag_ci_idx ON equipment_assets (lower(asset_tag)) WHERE asset_tag IS NOT NULL AND asset_tag <> '';
CREATE UNIQUE INDEX equipment_assets_serial_ci_idx ON equipment_assets (lower(serial_number)) WHERE serial_number IS NOT NULL AND serial_number <> '';
CREATE INDEX equipment_assets_item_status_idx ON equipment_assets(catalog_item_id, status);
CREATE INDEX equipment_assets_assigned_user_idx ON equipment_assets(assigned_user_id) WHERE assigned_user_id IS NOT NULL;
