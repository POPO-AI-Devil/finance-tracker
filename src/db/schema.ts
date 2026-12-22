import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  color: text("color").notNull().default("#64748b"),
  isPreset: integer("is_preset", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

const paymentColumns = () => ({
  provider: text("provider").notNull().default(""),
  paymentMethod: text("payment_method").notNull().default(""),
  currency: text("currency").notNull().default("CNY"),
  originalAmountCents: integer("original_amount_cents").notNull().default(0),
});

export const purchases = sqliteTable(
  "purchases",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    ...paymentColumns(),
    amountCents: integer("amount_cents").notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id),
    purchaseDate: text("purchase_date").notNull(), // YYYY-MM-DD
    channel: text("channel").notNull().default(""),
    note: text("note").notNull().default(""),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_purchases_date").on(table.purchaseDate),
    index("idx_purchases_category").on(table.categoryId),
    index("idx_purchases_date_category").on(table.purchaseDate, table.categoryId),
    index("idx_purchases_date_amount").on(table.purchaseDate, table.amountCents),
    index("idx_purchases_category_date").on(table.categoryId, table.purchaseDate),
    index("idx_purchases_provider_date").on(table.provider, table.purchaseDate),
    index("idx_purchases_payment_method_date").on(table.paymentMethod, table.purchaseDate),
    index("idx_purchases_amount").on(table.amountCents),
  ],
);

export const subscriptions = sqliteTable(
  "subscriptions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    ...paymentColumns(),
    amountCents: integer("amount_cents").notNull(),
    autoRenew: integer("auto_renew", { mode: "boolean" }).notNull().default(true),
    trialEndDate: text("trial_end_date"),
    billingCycle: text("billing_cycle", { enum: ["monthly", "yearly", "weekly", "quarterly", "custom"] }).notNull(),
    intervalMonths: integer("interval_months").notNull().default(1),
    billingAnchor: text("billing_anchor"),
    generatedThrough: text("generated_through"),
    startDate: text("start_date").notNull(), // YYYY-MM-DD
    nextBillingDate: text("next_billing_date").notNull(), // YYYY-MM-DD
    status: text("status", { enum: ["active", "cancelled"] })
      .notNull()
      .default("active"),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id),
    note: text("note").notNull().default(""),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_subscriptions_status").on(table.status),
    index("idx_subscriptions_next_billing").on(table.nextBillingDate),
    index("idx_subscriptions_category").on(table.categoryId),
  ],
);

export type CategoryRow = typeof categories.$inferSelect;
export type NewCategoryRow = typeof categories.$inferInsert;
export type PurchaseRow = typeof purchases.$inferSelect;
export type NewPurchaseRow = typeof purchases.$inferInsert;
export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type NewSubscriptionRow = typeof subscriptions.$inferInsert;

export const charges = sqliteTable("subscription_charges", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subscriptionId: integer("subscription_id").notNull().references(() => subscriptions.id, { onDelete: "cascade" }),
  dueDate: text("due_date").notNull(),
  status: text("status", { enum: ["pending", "paid", "skipped"] }).notNull(),
  currency: text("currency").notNull(),
  originalAmountCents: integer("original_amount_cents").notNull(),
  amountCents: integer("amount_cents").notNull(),
  paidAt: text("paid_at"),
  note: text("note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [
  uniqueIndex("subscription_due").on(table.subscriptionId, table.dueDate),
  index("idx_charges_date").on(table.dueDate),
  index("idx_charges_date_status").on(table.dueDate, table.status),
]);

export type Charge = typeof charges.$inferSelect;

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const notificationLog = sqliteTable(
  "notification_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    subscriptionId: integer("subscription_id"),
    subscriptionName: text("subscription_name").notNull().default(""),
    eventType: text("event_type", { enum: ["billing", "trial", "test"] }).notNull(),
    dueDate: text("due_date").notNull(), // YYYY-MM-DD
    leadDays: integer("lead_days").notNull(),
    channel: text("channel", { enum: ["ntfy", "telegram", "email"] }).notNull(),
    status: text("status", { enum: ["sent", "failed"] }).notNull(),
    errorMessage: text("error_message").notNull().default(""),
    sentAt: text("sent_at").notNull(),
  },
  (table) => [
    index("idx_notification_log_sent_at").on(table.sentAt),
    uniqueIndex("idx_notification_log_dedup")
      .on(table.subscriptionId, table.dueDate, table.leadDays, table.channel)
      .where(sql`${table.status} = 'sent' AND ${table.subscriptionId} IS NOT NULL`),
  ],
);

export type SettingRow = typeof settings.$inferSelect;
export type NewSettingRow = typeof settings.$inferInsert;
export type NotificationLogRow = typeof notificationLog.$inferSelect;
export type NewNotificationLogRow = typeof notificationLog.$inferInsert;

export const budgets = sqliteTable(
  "budgets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    budgetKey: text("budget_key").notNull().unique(),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "cascade" }),
    month: text("month"), // NULL = 每月沿用默认, YYYY-MM = 指定月份覆盖
    amountCents: integer("amount_cents").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_budgets_month").on(table.month),
    index("idx_budgets_category").on(table.categoryId),
  ],
);

export type BudgetRow = typeof budgets.$inferSelect;
export type NewBudgetRow = typeof budgets.$inferInsert;
