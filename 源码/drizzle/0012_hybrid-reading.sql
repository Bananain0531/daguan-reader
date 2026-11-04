CREATE TABLE `reading_analysis_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`book_id` text NOT NULL,
	`cache_key` text NOT NULL,
	`fingerprint` text NOT NULL,
	`request_json` text NOT NULL,
	`status` text NOT NULL,
	`phase` text NOT NULL,
	`cursor` integer DEFAULT -1 NOT NULL,
	`completed` integer DEFAULT 0 NOT NULL,
	`total` integer NOT NULL,
	`reused` integer DEFAULT 0 NOT NULL,
	`state_json` text DEFAULT '{}' NOT NULL,
	`result_json` text,
	`error` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`lease_token` text,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`next_at` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_reading_job_identity` ON `reading_analysis_jobs` (`owner_id`,`book_id`,`cache_key`);--> statement-breakpoint
CREATE INDEX `idx_reading_jobs_due` ON `reading_analysis_jobs` (`status`,`next_at`,`lease_until`);--> statement-breakpoint
CREATE TABLE `reading_book_chunks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_id` text NOT NULL,
	`book_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`chapter_index` integer NOT NULL,
	`first_paragraph` integer NOT NULL,
	`last_paragraph` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`payload_json` text NOT NULL,
	`search_text` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_reading_chunks_order` ON `reading_book_chunks` (`owner_id`,`book_id`,`ordinal`);--> statement-breakpoint
CREATE INDEX `idx_reading_chunks_chapter` ON `reading_book_chunks` (`owner_id`,`book_id`,`chapter_index`);--> statement-breakpoint
CREATE TABLE `reading_book_indexes` (
	`owner_id` text NOT NULL,
	`book_id` text NOT NULL,
	`generation` text NOT NULL,
	`status` text NOT NULL,
	`manifest_json` text NOT NULL,
	`byte_length` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `book_id`)
);
--> statement-breakpoint
CREATE TABLE `reading_job_notes` (
	`job_id` text NOT NULL,
	`level` integer NOT NULL,
	`ordinal` integer NOT NULL,
	`chapter_index` integer NOT NULL,
	`payload_json` text NOT NULL,
	`cache_key` text NOT NULL,
	PRIMARY KEY(`job_id`, `level`, `ordinal`)
);
--> statement-breakpoint
CREATE INDEX `idx_reading_job_notes_chapter` ON `reading_job_notes` (`job_id`,`chapter_index`,`level`,`ordinal`);--> statement-breakpoint
CREATE TABLE `reading_public_works` (
	`work_key` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`payload_json` text NOT NULL,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE VIRTUAL TABLE reading_book_fts USING fts5(search_text,content='reading_book_chunks',content_rowid='id',tokenize='porter unicode61');
--> statement-breakpoint
CREATE TRIGGER reading_chunks_fts_insert AFTER INSERT ON reading_book_chunks BEGIN
  INSERT INTO reading_book_fts(rowid,search_text) VALUES(new.id,new.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER reading_chunks_fts_delete AFTER DELETE ON reading_book_chunks BEGIN
  INSERT INTO reading_book_fts(reading_book_fts,rowid,search_text) VALUES('delete',old.id,old.search_text);
END;
