import { and, asc, desc, eq, like, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import { categories, purchases, subscriptions } from "@/db/schema";
import {
  calculateActiveMonthlyTotalCents,
  calculateMonthlyDashboardSummary,
  calculateMonthlyEquivalentCents,
  getCurrentYearMonth,
  getDaysUntilNextBilling,
  getRecentYearMonths,
  getTodayDateString,
  isSubscriptionDueSoon,
  isValidYearMonth,
  resolveEffectiveNextBillingDate,
  type BillingCycle,
  type SubscriptionStatus,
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

export interface PurchaseItem {
  id: number;
  name: string;
  amountCents: number;
  categoryId: number;
  categoryName: string;
  categoryColor: string;
  purchaseDate: string;
  channel: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionItem {
  id: number;
  name: string;
  amountCents: number;
  billingCycle: BillingCycle;
  startDate: string;
  nextBillingDate: string;
  status: SubscriptionStatus;
  categoryId: number;
  categoryName: string;
  categoryColor: string;
  note: string;
  monthlyEquivalentCents: number;
  daysUntilNextBilling: number;
  dueSoon: boolean;
  createdAt: string;
  updatedAt: string;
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
  row: {
    id: number;
    name: string;
    amountCents: number;
    billingCycle: BillingCycle;
    startDate: string;
    nextBillingDate: string;
    status: SubscriptionStatus;
    categoryId: number;
    categoryName: string;
    categoryColor: string;
    note: string;
    createdAt: string;
    updatedAt: string;
  },
  referenceDate: string = getTodayDateString(),
): SubscriptionItem {
  const effectiveNextBillingDate = resolveEffectiveNextBillingDate(row, referenceDate);
  const daysUntilNextBilling = getDaysUntilNextBilling(effectiveNextBillingDate, referenceDate);
  const dueSoon = isSubscriptionDueSoon(
    { nextBillingDate: effectiveNextBillingDate, status: row.status },
    referenceDate,
  );
  return {
    ...row,
    nextBillingDate: effectiveNextBillingDate,
    monthlyEquivalentCents: calculateMonthlyEquivalentCents(row.amountCents, row.billingCycle),
    daysUntilNextBilling,
    dueSoon,
  };
}

export function listPurchases(filters?: {
  month?: string;
  categoryId?: number;
  search?: string;
}): PurchaseItem[] {
  const db = getDb();
  const conditions = [];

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
      id: purchases.id,
      name: purchases.name,
      amountCents: purchases.amountCents,
      categoryId: purchases.categoryId,
      categoryName: categories.name,
      categoryColor: categories.color,
      purchaseDate: purchases.purchaseDate,
      channel: purchases.channel,
      note: purchases.note,
      createdAt: purchases.createdAt,
      updatedAt: purchases.updatedAt,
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

export function listSubscriptions(referenceDate: string = getTodayDateString()): {
  items: SubscriptionItem[];
  activeMonthlyTotalCents: number;
  activeCount: number;
  dueSoonCount: number;
} {
  const db = getDb();
  const rows = db
    .select({
      id: subscriptions.id,
      name: subscriptions.name,
      amountCents: subscriptions.amountCents,
      billingCycle: subscriptions.billingCycle,
      startDate: subscriptions.startDate,
      nextBillingDate: subscriptions.nextBillingDate,
      status: subscriptions.status,
      categoryId: subscriptions.categoryId,
      categoryName: categories.name,
      categoryColor: categories.color,
      note: subscriptions.note,
      createdAt: subscriptions.createdAt,
      updatedAt: subscriptions.updatedAt,
    })
    .from(subscriptions)
    .innerJoin(categories, eq(subscriptions.categoryId, categories.id))
    .all();

  const items: SubscriptionItem[] = rows.map((row) => enrichSubscriptionRow(row, referenceDate));

  items.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "active" ? -1 : 1;
    }
    if (a.nextBillingDate !== b.nextBillingDate) {
      return a.nextBillingDate.localeCompare(b.nextBillingDate);
    }
    return b.id - a.id;
  });

  const activeItems = items.filter((i) => i.status === "active");
  const activeMonthlyTotalCents = calculateActiveMonthlyTotalCents(items);
  const dueSoonCount = items.filter((i) => i.dueSoon).length;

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

  const allPurchases = db
    .select({
      id: purchases.id,
      amountCents: purchases.amountCents,
      categoryId: purchases.categoryId,
      purchaseDate: purchases.purchaseDate,
    })
    .from(purchases)
    .all();

  const allSubscriptions = db
    .select({
      id: subscriptions.id,
      amountCents: subscriptions.amountCents,
      billingCycle: subscriptions.billingCycle,
      startDate: subscriptions.startDate,
      nextBillingDate: subscriptions.nextBillingDate,
      status: subscriptions.status,
      categoryId: subscriptions.categoryId,
    })
    .from(subscriptions)
    .all();

  const summary = calculateMonthlyDashboardSummary({
    targetMonth,
    purchases: allPurchases,
    subscriptions: allSubscriptions,
    categories: allCategories,
    trendMonths: 12,
    referenceDate: today,
  });

  const { items: subscriptionItems, activeMonthlyTotalCents } = listSubscriptions(today);
  const dueSoonSubscriptions = subscriptionItems.filter((sub) => sub.dueSoon);

  const monthSet = new Set<string>(getRecentYearMonths(currentMonth, 12));
  monthSet.add(targetMonth);
  for (const p of allPurchases) {
    monthSet.add(p.purchaseDate.slice(0, 7));
  }
  const availableMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

  return {
    summary,
    dueSoonSubscriptions,
    activeMonthlyTotalCents,
    availableMonths,
  };
}
