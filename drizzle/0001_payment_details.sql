ALTER TABLE `purchases` ADD `provider` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `purchases` ADD `payment_method` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `purchases` ADD `currency` text DEFAULT 'CNY' NOT NULL;--> statement-breakpoint
ALTER TABLE `purchases` ADD `original_amount_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `provider` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `payment_method` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `currency` text DEFAULT 'CNY' NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `original_amount_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `auto_renew` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `trial_end_date` text;--> statement-breakpoint
UPDATE purchases SET original_amount_cents = amount_cents WHERE currency = 'CNY';
--> statement-breakpoint
UPDATE subscriptions SET original_amount_cents = amount_cents WHERE currency = 'CNY';
--> statement-breakpoint
-- Leave empty databases to ensurePresetCategories so they get all ten presets.
WITH added(name, color, position) AS (
  VALUES ('AI 服务', '#10b981', 7), ('云服务', '#2563eb', 8), ('软件工具', '#d97706', 9)
)
INSERT INTO categories(name, color, sort_order, is_preset, created_at)
SELECT name, color, position, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM added WHERE EXISTS (SELECT 1 FROM categories)
ON CONFLICT(name) DO NOTHING;
