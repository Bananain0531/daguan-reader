CREATE TABLE `reading_text_objects` (
	`owner_id` text NOT NULL,
	`object_key` text NOT NULL,
	`version` text NOT NULL,
	`byte_length` integer NOT NULL,
	`part_count` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `object_key`)
);
--> statement-breakpoint
CREATE TABLE `reading_text_parts` (
	`owner_id` text NOT NULL,
	`object_key` text NOT NULL,
	`version` text NOT NULL,
	`part_index` integer NOT NULL,
	`content` text NOT NULL,
	PRIMARY KEY(`owner_id`, `object_key`, `version`, `part_index`)
);
