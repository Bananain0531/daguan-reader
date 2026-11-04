CREATE TABLE `reading_analysis_cache` (
	`owner_id` text NOT NULL,
	`book_id` text NOT NULL,
	`cache_key` text NOT NULL,
	`result_json` text NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `book_id`, `cache_key`)
);
