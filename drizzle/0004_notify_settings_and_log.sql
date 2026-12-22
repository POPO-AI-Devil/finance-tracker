CREATE TABLE `notification_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`subscription_id` integer,
	`subscription_name` text DEFAULT '' NOT NULL,
	`event_type` text NOT NULL,
	`due_date` text NOT NULL,
	`lead_days` integer NOT NULL,
	`channel` text NOT NULL,
	`status` text NOT NULL,
	`error_message` text DEFAULT '' NOT NULL,
	`sent_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_notification_log_sent_at` ON `notification_log` (`sent_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_notification_log_dedup` ON `notification_log` (`subscription_id`,`due_date`,`lead_days`,`channel`) WHERE "notification_log"."status" = 'sent' AND "notification_log"."subscription_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
