CREATE TABLE knowledge_article_feedback (
  article_id uuid NOT NULL REFERENCES knowledge_articles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  helpful boolean NOT NULL,
  explanation text CHECK (length(explanation)<=500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(article_id,user_id)
);
