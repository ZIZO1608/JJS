ALTER TABLE `order_lines` ADD `discount` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `order_lines` ADD `discount_rule` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `line_discount` real DEFAULT 0 NOT NULL;