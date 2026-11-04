CREATE TABLE `reading_analysis_cutoffs` (
	`owner_id` text NOT NULL,
	`book_id` text NOT NULL,
	`chapter_index` integer NOT NULL,
	`paragraph_index` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `book_id`)
);
--> statement-breakpoint
CREATE TABLE `reading_analysis_settings` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`settings_json` text NOT NULL,
	`updated_at` integer NOT NULL
);
