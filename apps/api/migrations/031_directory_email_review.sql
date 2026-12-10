ALTER TABLE directory_accounts ADD COLUMN pending_email text, ADD COLUMN pending_current_email text, ADD COLUMN pending_observed_at timestamptz;
