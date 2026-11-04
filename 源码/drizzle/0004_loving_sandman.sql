CREATE TABLE `reading_summary_blocks` (
	`owner_id` text NOT NULL,
	`book_id` text NOT NULL,
	`block_key` text NOT NULL,
	`payload_json` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `book_id`, `block_key`)
);
