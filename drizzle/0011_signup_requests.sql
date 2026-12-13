CREATE TABLE `signup_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`deleted_at` text,
	`synced_at` text,
	`type` text DEFAULT 'business' NOT NULL,
	`name` text NOT NULL,
	`business_name` text DEFAULT '' NOT NULL,
	`phone` text NOT NULL,
	`phone_digits` text NOT NULL,
	`area` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`lat` real,
	`lng` real,
	`language` text DEFAULT 'ar' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`client_id` text,
	`decided_by` text,
	`decided_at` text,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `signup_requests_status_idx` ON `signup_requests` (`status`);--> statement-breakpoint
CREATE INDEX `signup_requests_phone_idx` ON `signup_requests` (`phone_digits`);