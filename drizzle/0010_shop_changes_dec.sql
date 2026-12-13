CREATE TABLE `discount_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`deleted_at` text,
	`synced_at` text,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`min_qty` integer NOT NULL,
	`amount_per_piece` real NOT NULL,
	`currency` text NOT NULL,
	`applies_to` text DEFAULT 'all' NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`client_id` text,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`user_agent` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_endpoint_uq` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `push_user_idx` ON `push_subscriptions` (`user_id`);--> statement-breakpoint
CREATE INDEX `push_client_idx` ON `push_subscriptions` (`client_id`);--> statement-breakpoint
CREATE TABLE `undo_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`state` text DEFAULT 'done' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `undo_steps_created_idx` ON `undo_steps` (`created_at`);--> statement-breakpoint
ALTER TABLE `order_lines` ADD `list_price` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `order_requests` ADD `edit_of_order_id` text REFERENCES orders(id);--> statement-breakpoint
ALTER TABLE `order_requests` ADD `edited_at` text;--> statement-breakpoint
ALTER TABLE `payment_methods` ADD `qr_image` text DEFAULT '' NOT NULL;