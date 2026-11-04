-- Image understanding is opt-in and shares its provider profile's encrypted key.
-- Existing text models, active settings and credentials remain unchanged.
ALTER TABLE reading_ai_connections ADD COLUMN vision_model TEXT;
ALTER TABLE reading_ai_connection_profiles ADD COLUMN vision_model TEXT;
