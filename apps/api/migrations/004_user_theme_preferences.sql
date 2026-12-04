ALTER TABLE users
  ADD COLUMN theme_preference text NOT NULL DEFAULT 'organization'
  CHECK (theme_preference IN ('organization', 'light', 'dark'));
