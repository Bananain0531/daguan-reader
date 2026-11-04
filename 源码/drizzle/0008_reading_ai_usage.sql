CREATE TABLE `reading_ai_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`day` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_reading_ai_usage_day_owner` ON `reading_ai_usage` (`day`,`owner_id`);--> statement-breakpoint
CREATE INDEX `idx_reading_ai_usage_owner_created` ON `reading_ai_usage` (`owner_id`,`created_at`);