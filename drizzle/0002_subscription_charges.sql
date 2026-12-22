CREATE TABLE `subscription_charges` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`subscription_id` integer NOT NULL,
	`due_date` text NOT NULL,
	`status` text NOT NULL,
	`currency` text NOT NULL,
	`original_amount_cents` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`paid_at` text,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_due` ON `subscription_charges` (`subscription_id`,`due_date`);--> statement-breakpoint
CREATE INDEX `idx_charges_date` ON `subscription_charges` (`due_date`);--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `interval_months` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `generated_through` text;
--> statement-breakpoint
-- Mark only pre-upgrade rows for transactional backfill in runMigrations.
UPDATE subscriptions SET generated_through = '';
