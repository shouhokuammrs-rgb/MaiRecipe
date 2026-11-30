CREATE TABLE `deals` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`store` text DEFAULT '' NOT NULL,
	`name` text NOT NULL,
	`label` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`price` integer,
	`from_day` text NOT NULL,
	`until_day` text NOT NULL,
	`ingredient` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `deals_group_until_idx` ON `deals` (`group_id`,`until_day`);