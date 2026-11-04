CREATE TABLE `reading_word_reviews` (
	`owner_id` text NOT NULL,
	`favorite_id` text NOT NULL,
	`version` integer NOT NULL,
	`stage` integer NOT NULL,
	`interval_days` integer NOT NULL,
	`due_at` integer NOT NULL,
	`last_reviewed_at` integer NOT NULL,
	`lapses` integer NOT NULL,
	`last_event_id` text NOT NULL,
	`last_rating` text NOT NULL,
	PRIMARY KEY(`owner_id`, `favorite_id`),
	FOREIGN KEY (`owner_id`,`favorite_id`) REFERENCES `reading_favorites`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_word_reviews_owner_due` ON `reading_word_reviews` (`owner_id`,`due_at`);