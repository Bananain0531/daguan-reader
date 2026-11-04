ALTER TABLE reading_ai_connections ADD COLUMN service TEXT NOT NULL DEFAULT 'generic';
ALTER TABLE reading_ai_connections ADD COLUMN web_search INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reading_ai_connections ADD COLUMN search_protocol TEXT NOT NULL DEFAULT 'none';
