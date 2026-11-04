CREATE TABLE `library_books` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`author` text NOT NULL,
	`format` text NOT NULL,
	`chapter_count` integer NOT NULL,
	`object_key` text,
	`chapter_index` integer DEFAULT 0 NOT NULL,
	`page_index` integer DEFAULT 0 NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `idx_library_books_owner_updated` ON `library_books` (`owner_id`,`updated_at`);