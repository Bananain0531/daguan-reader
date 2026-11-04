CREATE TABLE IF NOT EXISTS reading_ai_connections (
  owner_id TEXT PRIMARY KEY NOT NULL,
  endpoint TEXT NOT NULL,
  model TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  revision TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
