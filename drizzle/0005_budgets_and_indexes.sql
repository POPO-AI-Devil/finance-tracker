CREATE TABLE `budgets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`budget_key` text NOT NULL,
	`category_id` integer,
	`month` text,
	`amount_cents` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budgets_budget_key_unique` ON `budgets` (`budget_key`);--> statement-breakpoint
CREATE INDEX `idx_budgets_month` ON `budgets` (`month`);--> statement-breakpoint
CREATE INDEX `idx_budgets_category` ON `budgets` (`category_id`);--> statement-breakpoint
CREATE INDEX `idx_charges_date_status` ON `subscription_charges` (`due_date`,`status`);--> statement-breakpoint
CREATE INDEX `idx_purchases_date_category` ON `purchases` (`purchase_date`,`category_id`);--> statement-breakpoint
CREATE INDEX `idx_purchases_date_amount` ON `purchases` (`purchase_date`,`amount_cents`);