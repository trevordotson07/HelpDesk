ALTER TABLE tickets
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
