CREATE TABLE IF NOT EXISTS reading_ai_connection_profiles (
  owner_id TEXT NOT NULL,
  service TEXT NOT NULL DEFAULT 'generic',
  endpoint TEXT NOT NULL,
  model TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  revision TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  web_search INTEGER NOT NULL DEFAULT 0,
  search_protocol TEXT NOT NULL DEFAULT 'none',
  PRIMARY KEY (owner_id, service)
);

-- Preserve each account's existing encrypted configuration during the upgrade.
INSERT INTO reading_ai_connection_profiles (owner_id, service, endpoint, model, encrypted_key, revision, updated_at, web_search, search_protocol)
SELECT owner_id, service, endpoint, model, encrypted_key, revision, updated_at, web_search, search_protocol
FROM reading_ai_connections
WHERE 1
ON CONFLICT(owner_id, service) DO NOTHING;
