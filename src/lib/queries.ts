import { syncCharges } from "@/db/charges";
import { getTableColumns, between, and, asc, desc, eq, like, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import { categories, purchases, subscriptions, charges } from "@/db/schema";
import {
  calculateMonthlyDashboardSummary,
  calculateMonthlyEquivalentCents,
  getCurrentYearMonth,
  getDaysUntilNextBilling,
  getRecentYearMonths,
  getTodayDateString,
  isSubscriptionDueSoon,
  isValidYearMonth,
  matchesSubscriptionFilter,
  resolveEffectiveNextBillingDate,
  type SubscriptionStatusFilter,
} from "./finance";

export interface CategoryWithUsage {
  id: number;
  name: string;
  color: string;
  isPreset: boolean;
  isProtected: boolean;
  sortOrder: number;
  purchaseCount: number;
  subscriptionCount: number;
}

type WithCategory = { categoryName: string; categoryColor: string };
export type PurchaseItem = typeof purchases.$inferSelect & WithCategory;
type SubscriptionRecord = Omit<typeof subscriptions.$inferSelect, "generatedThrough" | "intervalMonths" | "billingAnchor"> &
  WithCategory & { intervalMonths?: number; billingAnchor?: string | null };
export interface SubscriptionItem extends SubscriptionRecord {
  monthlyEquivalentCents: number;
  daysUntilNextBilling: number;
  dueSoon: boolean;
  reminderKind: "trial" | "expiry" | "billing";
  upcomingTrial: boolean;
  inTrial: boolean;
  expired: boolean;
}

export function listProviders() {
  const db = getDb();
  return db.select({ provider: purchases.provider }).from(purchases)
    .union(db.select({ provider: subscriptions.provider }).from(subscriptions))
    .all().map(row => row.provider).filter(Boolean);
}

export function listCategoriesWithUsage(): CategoryWithUsage[] {
  const db = getDb();
  const rows = db
    .select()
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.id))
    .all();

  const purchaseCounts = db
    .select({
      categoryId: purchases.categoryId,
      count: sql<number>`count(*)`,
    })
    .from(purchases)
    .groupBy(purchases.categoryId)
    .all();

  const subCounts = db
    .select({
      categoryId: subscriptions.categoryId,
      count: sql<number>`count(*)`,
    })
    .from(subscriptions)
    .groupBy(subscriptions.categoryId)
    .all();

  const pMap = new Map(purchaseCounts.map((r) => [r.categoryId, Number(r.count)]));
  const sMap = new Map(subCounts.map((r) => [r.categoryId, Number(r.count)]));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    color: row.color,
    isPreset: Boolean(row.isPreset),
    isProtected: row.name === DEFAULT_FALLBACK_CATEGORY_NAME,
    sortOrder: row.sortOrder,
    purchaseCount: pMap.get(row.id) ?? 0,
    subscriptionCount: sMap.get(row.id) ?? 0,
  }));
}

export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}

export function enrichSubscriptionRow(
  row: SubscriptionRecord,
  referenceDate: string = getTodayDateString(),
): SubscriptionItem {
  const effectiveNextBillingDate = resolveEffectiveNextBillingDate(row, referenceDate);
  const expired = !row.autoRenew && effectiveNextBillingDate < referenceDate;
  const trialEnd = row.status === "active" && !expired && row.trialEndDate &&
    row.trialEndDate >= referenceDate ? row.trialEndDate : null;
  const inTrial = !!trialEnd && row.startDate <= referenceDate;
  const upcomingTrial = !!trialEnd && row.startDate > referenceDate;
  // A scheduled debit inside the free window is not a reminder event.
  const remindTrial = trialEnd && (row.autoRenew || trialEnd < effectiveNextBillingDate);
  const reminderDate = remindTrial ? trialEnd : effectiveNextBillingDate;
  const reminderKind = remindTrial ? "trial" : row.autoRenew ? "billing" : "expiry";
  const daysUntilNextBilling = getDaysUntilNextBilling(reminderDate, referenceDate);
  const dueSoon = isSubscriptionDueSoon(
    { nextBillingDate: reminderDate, status: row.status },
    referenceDate,
  );
  return {
    ...row,
    inTrial,
    upcomingTrial,
    reminderKind,
    expired,
    nextBillingDate: effectiveNextBillingDate,
    monthlyEquivalentCents: expired || trialEnd ? 0 : calculateMonthlyEquivalentCents(row.amountCents, row.billingCycle, row.intervalMonths),
    daysUntilNextBilling,
    dueSoon,
  };
}

export function listPurchases(filters?: {
  provider?: string;
  month?: string;
  categoryId?: number;
  search?: string;
}): PurchaseItem[] {
  const db = getDb();
  const conditions = [];
  if (filters?.provider) conditions.push(eq(purchases.provider, filters.provider));

  if (filters?.month && isValidYearMonth(filters.month)) {
    conditions.push(like(purchases.purchaseDate, `${filters.month}-%`));
  }
  if (filters?.categoryId && Number.isInteger(filters.categoryId) && filters.categoryId > 0) {
    conditions.push(eq(purchases.categoryId, filters.categoryId));
  }
  if (filters?.search && filters.search.trim()) {
    const escaped = escapeLikePattern(filters.search.trim());
    conditions.push(sql`${purchases.name} like ${`%${escaped}%`} escape '\\'`);
  }

  const baseQuery = db
    .select({
      ...getTableColumns(purchases),
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(purchases)
    .innerJoin(categories, eq(purchases.categoryId, categories.id));

  const rows =
    conditions.length > 0
      ? baseQuery
          .where(and(...conditions))
          .orderBy(desc(purchases.purchaseDate), desc(purchases.id))
          .all()
      : baseQuery.orderBy(desc(purchases.purchaseDate), desc(purchases.id)).all();

  return rows;
}

export interface SubscriptionFilterOptions {
  provider?: string;
  status?: SubscriptionStatusFilter;
}

export function listSubscriptions(
  referenceDate: string = getTodayDateString(),
  filter?: string | SubscriptionFilterOptions,
  sync = true,
): {
  items: SubscriptionItem[];
  activeMonthlyTotalCents: number;
  activeCount: number;
  dueSoonCount: number;
} {
  const provider = typeof filter === "string" ? filter : filter?.provider;
  const status = typeof filter === "string" ? undefined : filter?.status;

  const db = getDb();
  if (sync) syncCharges(db, referenceDate);
  const rows = db
    .select({
      ...getTableColumns(subscriptions),
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(subscriptions)
    .innerJoin(categories, eq(subscriptions.categoryId, categories.id))
    .where(provider ? eq(subscriptions.provider, provider) : undefined)
    .all();

  const allItems: SubscriptionItem[] = rows.map((row) => enrichSubscriptionRow(row, referenceDate));

  allItems.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "active" ? -1 : 1;
    }
    if (a.nextBillingDate !== b.nextBillingDate) {
      return a.nextBillingDate.localeCompare(b.nextBillingDate);
    }
    return b.id - a.id;
  });

  const activeItems = allItems.filter((i) => i.status === "active" && !i.expired);
  const activeMonthlyTotalCents = activeItems.reduce((sum, item) => sum + item.monthlyEquivalentCents, 0);
  const dueSoonCount = allItems.filter((i) => i.dueSoon).length;
  const items =
    status && status !== "all"
      ? allItems.filter((item) => matchesSubscriptionFilter(item, { status }))
      : allItems;

  return {
    items,
    activeMonthlyTotalCents,
    activeCount: activeItems.length,
    dueSoonCount,
  };
}

export function getDashboardData(requestedMonth?: string) {
  const db = getDb();
  const today = getTodayDateString();
  const currentMonth = getCurrentYearMonth();
  const targetMonth =
    requestedMonth && isValidYearMonth(requestedMonth) ? requestedMonth : currentMonth;

  const allCategories = db
    .select({
      id: categories.id,
      name: categories.name,
      color: categories.color,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.id))
    .all();

  const from = getRecentYearMonths(targetMonth, 12)[0] + "-01";
  const through = targetMonth + "-31";
  const allPurchases = db
    .select({
      id: purchases.id,
      provider: purchases.provider,
      amountCents: purchases.amountCents,
      categoryId: purchases.categoryId,
      purchaseDate: purchases.purchaseDate,
    })
    .from(purchases)
    .where(between(purchases.purchaseDate, from, through))
    .all();

  const { items: subscriptionItems, activeMonthlyTotalCents } = listSubscriptions(today);
  const history = db.select({
    subscriptionId: charges.subscriptionId, dueDate: charges.dueDate,
    status: charges.status, amountCents: charges.amountCents,
  }).from(charges).where(between(charges.dueDate, from, through)).all();
  const summary = calculateMonthlyDashboardSummary({
    targetMonth,
    purchases: allPurchases,
    subscriptions: db.select().from(subscriptions).all(),
    charges: history,
    categories: allCategories,
    trendMonths: 12,
    referenceDate: today,
  });

  const dueSoonSubscriptions = subscriptionItems.filter((sub) => sub.dueSoon);

  const monthSet = new Set<string>(getRecentYearMonths(currentMonth, 12));
  monthSet.add(targetMonth);
  const recordedMonths = db.selectDistinct({ month: sql<string>`substr(${charges.dueDate}, 1, 7)` }).from(charges)
    .union(db.selectDistinct({ month: sql<string>`substr(${purchases.purchaseDate}, 1, 7)` }).from(purchases)).all();
  for (const { month } of recordedMonths) monthSet.add(month);
  const availableMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

  return {
    summary,
    dueSoonSubscriptions,
    activeMonthlyTotalCents,
    availableMonths,
    hasAnyRecords: recordedMonths.length > 0 || subscriptionItems.length > 0,
  };
}
