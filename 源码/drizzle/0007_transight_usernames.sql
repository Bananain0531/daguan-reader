ALTER TABLE `transight_auth_users` ADD `username` text;--> statement-breakpoint
CREATE UNIQUE INDEX `transight_auth_users_username_unique` ON `transight_auth_users` (`username`);