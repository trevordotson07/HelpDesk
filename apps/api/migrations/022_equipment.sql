CREATE TABLE equipment_catalog (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, description text NOT NULL DEFAULT '',
 price numeric(12,2) NOT NULL DEFAULT 0 CHECK(price >= 0), available boolean NOT NULL DEFAULT true,
 approval_required boolean NOT NULL DEFAULT true
);
CREATE TABLE equipment_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), requester_id uuid NOT NULL REFERENCES users(id),
 item_id uuid NOT NULL REFERENCES equipment_catalog(id), justification text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined','ordered','setup','delivered','confirmed')),
 decision_note text NOT NULL DEFAULT '', updated_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE equipment_catalog ADD COLUMN approval_minimum numeric(12,2) NOT NULL DEFAULT 0 CHECK(approval_minimum>=0), ADD COLUMN approver_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE equipment_requests ADD COLUMN ticket_id uuid REFERENCES tickets(id), ADD COLUMN approver_ids uuid[] NOT NULL DEFAULT '{}';
