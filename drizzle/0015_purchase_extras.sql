ALTER TABLE `purchases` ADD `extras_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `purchases` ADD `direct_usd` real DEFAULT 0 NOT NULL;