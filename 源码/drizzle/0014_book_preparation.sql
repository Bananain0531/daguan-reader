CREATE TABLE reading_index_jobs (
  id text PRIMARY KEY NOT NULL,
  owner_id text NOT NULL,
  book_id text NOT NULL,
  generation text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  completed integer NOT NULL DEFAULT 0,
  total integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  error text,
  lease_token text,
  lease_until integer NOT NULL DEFAULT 0,
  next_at integer NOT NULL DEFAULT 0,
  updated_at integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_reading_index_job_identity ON reading_index_jobs(owner_id,book_id);
--> statement-breakpoint
CREATE INDEX idx_reading_index_jobs_due ON reading_index_jobs(status,next_at,lease_until);
