ALTER TABLE user_sessions
  DROP CONSTRAINT user_sessions_id_check;

ALTER TABLE user_sessions
  ADD CONSTRAINT user_sessions_id_check CHECK (id ~ '^[A-Za-z0-9_-]{43}$');
