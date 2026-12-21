CREATE TABLE `order_promotions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`deleted_at` text,
	`synced_at` text,
	`order_id` text NOT NULL,
	`rule_id` text NOT NULL,
	`client_id` text,
	`business_date` text NOT NULL,
	`kind` text NOT NULL,
	`name_ar` text NOT NULL,
	`name_en` text NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`currency` text NOT NULL,
	`amount_usd` real DEFAULT 0 NOT NULL,
	`gift_qty` integer DEFAULT 0 NOT NULL,
	`gift_value` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`rule_id`) REFERENCES `discount_rules`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_promotions_rule_idx` ON `order_promotions` (`rule_id`,`business_date`);--> statement-breakpoint
CREATE INDEX `order_promotions_client_idx` ON `order_promotions` (`client_id`,`rule_id`);--> statement-breakpoint
CREATE INDEX `order_promotions_order_idx` ON `order_promotions` (`order_id`);--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `kind` text DEFAULT 'per_piece' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `trigger` text DEFAULT 'pieces' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `min_amount` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `product_ids_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `category_ids_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `pct` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `amount_off` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `gift_qty` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `gift_mode` text DEFAULT 'client' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `gift_product_ids_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `repeat` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `start_date` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `end_date` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `days_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `from_time` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `to_time` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `audience` text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `audience_ids_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `limit_per` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `max_uses` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `discount_rules` ADD `stacks` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `order_requests` ADD `gifts_json` text DEFAULT '[]' NOT NULL;