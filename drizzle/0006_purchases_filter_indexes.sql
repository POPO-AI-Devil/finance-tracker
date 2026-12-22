CREATE INDEX `idx_purchases_category_date` ON `purchases` (`category_id`,`purchase_date`);--> statement-breakpoint
CREATE INDEX `idx_purchases_provider_date` ON `purchases` (`provider`,`purchase_date`);--> statement-breakpoint
CREATE INDEX `idx_purchases_payment_method_date` ON `purchases` (`payment_method`,`purchase_date`);--> statement-breakpoint
CREATE INDEX `idx_purchases_amount` ON `purchases` (`amount_cents`);