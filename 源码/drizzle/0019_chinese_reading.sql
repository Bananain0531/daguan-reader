-- Additive Chinese reading state. Existing English progress and research data remain intact.
CREATE TABLE IF NOT EXISTS chinese_reading_books (
  owner_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  content_revision TEXT NOT NULL,
  state_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, book_id)
);
CREATE INDEX IF NOT EXISTS idx_chinese_reading_updated ON chinese_reading_books(owner_id, updated_at);
CREATE TABLE IF NOT EXISTS chinese_reading_preferences (
  owner_id TEXT PRIMARY KEY NOT NULL,
  preferences_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
