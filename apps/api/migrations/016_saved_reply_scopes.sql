ALTER TABLE saved_replies
  ADD COLUMN visibility varchar(12) NOT NULL DEFAULT 'public'
    CHECK (visibility IN ('public', 'internal')),
  ADD COLUMN owner_id uuid REFERENCES users(id) ON DELETE CASCADE;

DROP INDEX saved_replies_name_ci_idx;

CREATE UNIQUE INDEX saved_replies_shared_name_ci_idx
  ON saved_replies (visibility, lower(name))
  WHERE owner_id IS NULL;

CREATE UNIQUE INDEX saved_replies_personal_name_ci_idx
  ON saved_replies (owner_id, visibility, lower(name))
  WHERE owner_id IS NOT NULL;
