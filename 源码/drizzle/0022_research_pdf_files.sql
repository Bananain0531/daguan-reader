CREATE TABLE IF NOT EXISTS research_pdf_files (
 owner_id TEXT NOT NULL,
 paper_id TEXT NOT NULL,
 generation TEXT NOT NULL,
 byte_length INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 parent_reset_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,paper_id)
);
CREATE TABLE IF NOT EXISTS research_pdf_uploads (
 owner_id TEXT NOT NULL,
 paper_id TEXT NOT NULL,
 upload_id TEXT NOT NULL,
 byte_length INTEGER NOT NULL,
 parent_reset_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,paper_id)
);
CREATE INDEX IF NOT EXISTS idx_research_pdf_upload_expiry ON research_pdf_uploads(expires_at);
CREATE TABLE IF NOT EXISTS research_pdf_chunks (
 owner_id TEXT NOT NULL,
 paper_id TEXT NOT NULL,
 generation TEXT NOT NULL,
 part_index INTEGER NOT NULL,
 byte_length INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 data_base64 TEXT NOT NULL,
 PRIMARY KEY(owner_id,paper_id,generation,part_index)
);
