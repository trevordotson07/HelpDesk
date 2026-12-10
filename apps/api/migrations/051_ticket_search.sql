ALTER TABLE tickets
  ADD COLUMN search_document tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A')
    || setweight(to_tsvector('simple', coalesce(description, '')), 'B')
  ) STORED;

CREATE INDEX tickets_search_document_gin_idx ON tickets USING GIN (search_document);
CREATE INDEX tickets_number_prefix_idx ON tickets ((ticket_number::text) text_pattern_ops);
CREATE INDEX users_display_name_search_prefix_idx ON users (lower(display_name) text_pattern_ops);
CREATE INDEX users_email_search_prefix_idx ON users (lower(email) text_pattern_ops);
CREATE INDEX teams_name_search_prefix_idx ON teams (lower(name) text_pattern_ops);
CREATE INDEX ticket_categories_name_search_prefix_idx ON ticket_categories (lower(name) text_pattern_ops);
CREATE INDEX ticket_priorities_name_search_prefix_idx ON ticket_priorities (lower(name) text_pattern_ops);
CREATE INDEX ticket_statuses_name_search_prefix_idx ON ticket_statuses (lower(name) text_pattern_ops);
