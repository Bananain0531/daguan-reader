CREATE TABLE IF NOT EXISTS research_cloud_papers (
  owner_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  mutation_token TEXT,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, paper_id)
);
CREATE INDEX IF NOT EXISTS idx_research_cloud_owner_updated ON research_cloud_papers(owner_id, deleted, updated_at);
CREATE TABLE IF NOT EXISTS research_cloud_annotations (
  owner_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('note','highlight')),
  annotation_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  byte_length INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, paper_id, kind, annotation_id)
);
CREATE INDEX IF NOT EXISTS idx_research_cloud_annotations_paper ON research_cloud_annotations(owner_id, paper_id, deleted, kind);
