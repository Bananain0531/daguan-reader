CREATE TABLE `reading_favorites` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`book_id` text NOT NULL,
	`kind` text NOT NULL,
	`book_title` text NOT NULL,
	`chapter_title` text NOT NULL,
	`text` text NOT NULL,
	`meaning` text NOT NULL,
	`context` text NOT NULL,
	`anchor_json` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `idx_reading_favorites_owner_created` ON `reading_favorites` (`owner_id`,`created_at`);