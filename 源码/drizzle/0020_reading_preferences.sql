-- Shared account appearance and separate mode typography. Does not move local PDFs.
CREATE TABLE IF NOT EXISTS reading_preferences (
  owner_id TEXT PRIMARY KEY NOT NULL,
  preferences_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  legacy_adopted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
