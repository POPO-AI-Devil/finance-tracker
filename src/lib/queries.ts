import { syncCharges } from "@/db/charges";
import {
  and,
  asc,
  between,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  like,
  lte,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb, type FinanceDatabase } from "@/db";
import { DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import { budgets, categories, purchases, subscriptions, charges, type BudgetRow } from "@/db/schema";
import { budgetKeyFor, type BudgetRule } from "./budgets";
import {
  addDays,
  calculateMonthlyEquivalentCents,
  getCurrentYearMonth,
  getDaysInMonth,
  getDaysUntilNextBilling,
  getRecentYearMonths,
  getTodayDateString,
  isSubscriptionDueSoon,
  isValidDateString,
  isValidYearMonth,
  resolveEffectiveNextBillingDate,
  type MonthlyTrendPoint,
  type SubscriptionStatusFilter,
  type SubscriptionSummaryInput,
} from "./finance";
import {
  matchesExtendedSubscriptionFilter,
  type ExtendedSubscriptionStatusFilter,
} from "./subscription-filters";
import {
  assembleAnnualSummary,
  assembleRangeDashboardSummary,
  collectEstimatedChargesInRange,
  createEmptyPeriodAggregates,
  mergeEstimatedChargesIntoAggregates,
  resolveDashboardDateRange,
  type AnnualSummary,
  type AnnualTopPurchaseItem,
  type DashboardPreset,
  type PeriodAggregates,
  type RangeDashboardSummary,
  type TrendGranularity,
} from "./stats";
import {
  DEFAULT_PURCHASE_PAGE_SIZE,
  MAX_PURCHASE_PAGE_SIZE,
  type BudgetBatchItem,
  type PurchaseFilterParams,
  type SubscriptionFilterParams,
} from "./validation";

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

export function listPaymentMethods(): string[] {
  const db = getDb();
  return db
    .select({ paymentMethod: purchases.paymentMethod })
    .from(purchases)
    .union(db.select({ paymentMethod: subscriptions.paymentMethod }).from(subscriptions))
    .all()
    .map((row) => row.paymentMethod)
    .filter(Boolean);
}

export function listPurchaseMonths(): string[] {
  const db = getDb();
  return db
    .selectDistinct({ month: sql<string>`substr(${purchases.purchaseDate}, 1, 7)` })
    .from(purchases)
    .orderBy(desc(sql`substr(${purchases.purchaseDate}, 1, 7)`))
    .all()
    .map((row) => row.month)
    .filter(Boolean);
}

export function getLatestPurchase(): PurchaseItem | null {
  const db = getDb();
  const row = db
    .select({
      ...getTableColumns(purchases),
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(purchases)
    .innerJoin(categories, eq(purchases.categoryId, categories.id))
    .orderBy(desc(purchases.id))
    .limit(1)
    .get();
  return row ?? null;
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

function buildPurchaseWhereClause(filters?: PurchaseFilterParams): SQL | undefined {
  if (!filters) return undefined;
  const conditions: SQL[] = [];

  if (filters.provider) {
    conditions.push(eq(purchases.provider, filters.provider));
  }
  if (filters.paymentMethod) {
    conditions.push(eq(purchases.paymentMethod, filters.paymentMethod));
  }
  if (filters.month && isValidYearMonth(filters.month)) {
    conditions.push(between(purchases.purchaseDate, `${filters.month}-01`, `${filters.month}-31`));
  }
  if (filters.startDate && isValidDateString(filters.startDate)) {
    conditions.push(gte(purchases.purchaseDate, filters.startDate));
  }
  if (filters.endDate && isValidDateString(filters.endDate)) {
    conditions.push(lte(purchases.purchaseDate, filters.endDate));
  }
  if (filters.categoryId && Number.isInteger(filters.categoryId) && filters.categoryId > 0) {
    conditions.push(eq(purchases.categoryId, filters.categoryId));
  }
  if (
    filters.minAmountCents !== undefined &&
    Number.isSafeInteger(filters.minAmountCents) &&
    filters.minAmountCents >= 0
  ) {
    conditions.push(gte(purchases.amountCents, filters.minAmountCents));
  }
  if (
    filters.maxAmountCents !== undefined &&
    Number.isSafeInteger(filters.maxAmountCents) &&
    filters.maxAmountCents >= 0
  ) {
    conditions.push(lte(purchases.amountCents, filters.maxAmountCents));
  }
  if (filters.search && filters.search.trim()) {
    const escaped = escapeLikePattern(filters.search.trim());
    conditions.push(sql`${purchases.name} like ${`%${escaped}%`} escape '\\'`);
  }
  if (filters.note && filters.note.trim()) {
    const escaped = escapeLikePattern(filters.note.trim());
    conditions.push(sql`${purchases.note} like ${`%${escaped}%`} escape '\\'`);
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

export function listPurchases(filters?: PurchaseFilterParams): PurchaseItem[] {
  const db = getDb();
  const whereClause = buildPurchaseWhereClause(filters);

  const baseQuery = db
    .select({
      ...getTableColumns(purchases),
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(purchases)
    .innerJoin(categories, eq(purchases.categoryId, categories.id));

  return whereClause
    ? baseQuery
        .where(whereClause)
        .orderBy(desc(purchases.purchaseDate), desc(purchases.id))
        .all()
    : baseQuery.orderBy(desc(purchases.purchaseDate), desc(purchases.id)).all();
}

export interface PurchasePageResult {
  items: PurchaseItem[];
  totalCount: number;
  totalCents: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function listPurchasesPage(
  filters?: PurchaseFilterParams,
  pagination?: { page?: number; pageSize?: number },
): PurchasePageResult {
  const db = getDb();
  const whereClause = buildPurchaseWhereClause(filters);

  const requestedPageSize =
    pagination?.pageSize &&
    Number.isInteger(pagination.pageSize) &&
    pagination.pageSize >= 1 &&
    pagination.pageSize <= MAX_PURCHASE_PAGE_SIZE
      ? pagination.pageSize
      : DEFAULT_PURCHASE_PAGE_SIZE;

  const requestedPage =
    pagination?.page && Number.isInteger(pagination.page) && pagination.page >= 1
      ? pagination.page
      : 1;

  const aggQuery = db
    .select({
      totalCount: sql<number>`count(*)`,
      totalCents: sql<number>`coalesce(sum(${purchases.amountCents}), 0)`,
    })
    .from(purchases);

  const aggRow = whereClause ? aggQuery.where(whereClause).get() : aggQuery.get();
  const totalCount = Number(aggRow?.totalCount ?? 0);
  const totalCents = Number(aggRow?.totalCents ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / requestedPageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * requestedPageSize;

  if (totalCount === 0) {
    return {
      items: [],
      totalCount: 0,
      totalCents: 0,
      page: 1,
      pageSize: requestedPageSize,
      totalPages: 1,
    };
  }

  const baseQuery = db
    .select({
      ...getTableColumns(purchases),
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(purchases)
    .innerJoin(categories, eq(purchases.categoryId, categories.id));

  const items = (whereClause ? baseQuery.where(whereClause) : baseQuery)
    .orderBy(desc(purchases.purchaseDate), desc(purchases.id))
    .limit(requestedPageSize)
    .offset(offset)
    .all();

  return {
    items,
    totalCount,
    totalCents,
    page,
    pageSize: requestedPageSize,
    totalPages,
  };
}

export interface SubscriptionFilterOptions extends SubscriptionFilterParams {
  status?: ExtendedSubscriptionStatusFilter;
}

export interface SubscriptionStatusCounts {
  all: number;
  active: number;
  expired: number;
  dueSoon: number;
  cancelled: number;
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
  expiredCount: number;
  cancelledCount: number;
  counts: SubscriptionStatusCounts;
} {
  const normalizedFilter: SubscriptionFilterOptions =
    typeof filter === "string" ? { provider: filter || undefined } : filter ?? {};
  const { provider, categoryId, search, status } = normalizedFilter;

  const db = getDb();
  if (sync) syncCharges(db, referenceDate);

  const conditions: SQL[] = [];
  if (provider) {
    conditions.push(eq(subscriptions.provider, provider));
  }
  if (categoryId && Number.isInteger(categoryId) && categoryId > 0) {
    conditions.push(eq(subscriptions.categoryId, categoryId));
  }
  if (search && search.trim()) {
    const escaped = escapeLikePattern(search.trim());
    conditions.push(sql`${subscriptions.name} like ${`%${escaped}%`} escape '\\'`);
  }

  const baseQuery = db
    .select({
      ...getTableColumns(subscriptions),
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(subscriptions)
    .innerJoin(categories, eq(subscriptions.categoryId, categories.id));

  const rows =
    conditions.length > 0
      ? baseQuery.where(and(...conditions)).all()
      : baseQuery.all();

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
  const expiredItems = allItems.filter((i) => i.status === "active" && i.expired);
  const cancelledItems = allItems.filter((i) => i.status === "cancelled");
  const dueSoonItems = allItems.filter((i) => i.dueSoon);

  const activeMonthlyTotalCents = activeItems.reduce(
    (sum, item) => sum + item.monthlyEquivalentCents,
    0,
  );
  const activeCount = activeItems.length;
  const expiredCount = expiredItems.length;
  const cancelledCount = cancelledItems.length;
  const dueSoonCount = dueSoonItems.length;

  const counts: SubscriptionStatusCounts = {
    all: allItems.length,
    active: activeCount,
    expired: expiredCount,
    dueSoon: dueSoonCount,
    cancelled: cancelledCount,
  };

  const items =
    status && status !== "all"
      ? allItems.filter((item) => matchesExtendedSubscriptionFilter(item, { status }))
      : allItems;

  return {
    items,
    activeMonthlyTotalCents,
    activeCount,
    dueSoonCount,
    expiredCount,
    cancelledCount,
    counts,
  };
}

export function listBudgets(): BudgetRow[] {
  const db = getDb();
  return db
    .select()
    .from(budgets)
    .orderBy(
      sql`case when ${budgets.categoryId} is null then 0 else 1 end`,
      asc(budgets.categoryId),
      sql`case when ${budgets.month} is null then 0 else 1 end`,
      asc(budgets.month),
      asc(budgets.id),
    )
    .all();
}

export function upsertBudget(input: {
  categoryId: number | null;
  month: string | null;
  amountCents: number;
}): { ok: true; budget: BudgetRow } | { ok: false; status: 400 | 404; error: string } {
  const db = getDb();
  if (input.categoryId !== null) {
    const cat = db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.id, input.categoryId))
      .get();
    if (!cat) {
      return { ok: false, status: 400, error: "所选分类不存在" };
    }
  }

  const key = budgetKeyFor(input.categoryId, input.month);
  const now = new Date().toISOString();
  const row = db
    .insert(budgets)
    .values({
      budgetKey: key,
      categoryId: input.categoryId,
      month: input.month,
      amountCents: input.amountCents,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: budgets.budgetKey,
      set: {
        amountCents: input.amountCents,
        updatedAt: now,
      },
    })
    .returning()
    .get();

  return { ok: true, budget: row };
}

export function saveBudgetsBatch(
  month: string | null,
  items: ReadonlyArray<BudgetBatchItem>,
): { ok: true; budgets: BudgetRow[] } | { ok: false; status: 400; error: string } {
  const db = getDb();
  const categoryIdsToCheck = items
    .map((i) => i.categoryId)
    .filter((id): id is number => id !== null);

  if (categoryIdsToCheck.length > 0) {
    const existingCats = db
      .select({ id: categories.id })
      .from(categories)
      .where(inArray(categories.id, categoryIdsToCheck))
      .all();
    const existingSet = new Set(existingCats.map((c) => c.id));
    for (const id of categoryIdsToCheck) {
      if (!existingSet.has(id)) {
        return { ok: false, status: 400, error: `分类 ID ${id} 不存在` };
      }
    }
  }

  const now = new Date().toISOString();
  db.transaction((tx) => {
    for (const item of items) {
      const key = budgetKeyFor(item.categoryId, month);
      if (item.amountCents === null) {
        tx.delete(budgets).where(eq(budgets.budgetKey, key)).run();
      } else {
        tx.insert(budgets)
          .values({
            budgetKey: key,
            categoryId: item.categoryId,
            month,
            amountCents: item.amountCents,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: budgets.budgetKey,
            set: {
              amountCents: item.amountCents,
              updatedAt: now,
            },
          })
          .run();
      }
    }
  });

  return { ok: true, budgets: listBudgets() };
}

export function deleteBudgetById(id: number): BudgetRow | null {
  const db = getDb();
  const deleted = db.delete(budgets).where(eq(budgets.id, id)).returning().get();
  return deleted ?? null;
}

function queryPeriodAggregates(params: {
  db: FinanceDatabase;
  from: string;
  to: string;
  today: string;
  activeSubscriptions: ReadonlyArray<SubscriptionSummaryInput>;
  granularity?: TrendGranularity;
  includeBreakdowns?: boolean;
}): PeriodAggregates {
  const {
    db,
    from,
    to,
    today,
    activeSubscriptions,
    granularity,
    includeBreakdowns = false,
  } = params;
  const agg = createEmptyPeriodAggregates();

  const purchaseCatRows = db
    .select({
      categoryId: purchases.categoryId,
      totalCents: sql<number>`coalesce(sum(${purchases.amountCents}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(purchases)
    .where(between(purchases.purchaseDate, from, to))
    .groupBy(purchases.categoryId)
    .all();

  for (const row of purchaseCatRows) {
    const cents = Number(row.totalCents);
    const cnt = Number(row.count);
    agg.purchaseTotalCents += cents;
    agg.purchaseCount += cnt;
    agg.purchaseByCategory.set(
      row.categoryId,
      (agg.purchaseByCategory.get(row.categoryId) ?? 0) + cents,
    );
  }

  const chargeCatRows = db
    .select({
      categoryId: subscriptions.categoryId,
      status: charges.status,
      totalCents: sql<number>`coalesce(sum(${charges.amountCents}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(charges)
    .innerJoin(subscriptions, eq(charges.subscriptionId, subscriptions.id))
    .where(
      and(
        between(charges.dueDate, from, to),
        inArray(charges.status, ["paid", "pending"]),
      ),
    )
    .groupBy(subscriptions.categoryId, charges.status)
    .all();

  for (const row of chargeCatRows) {
    const cents = Number(row.totalCents);
    const cnt = Number(row.count);
    agg.chargeCount += cnt;
    const catEntry = agg.chargeByCategory.get(row.categoryId) ?? {
      paid: 0,
      pending: 0,
      estimated: 0,
    };
    if (row.status === "paid") {
      agg.chargePaidCents += cents;
      catEntry.paid += cents;
    } else if (row.status === "pending") {
      agg.chargePendingCents += cents;
      catEntry.pending += cents;
    }
    agg.chargeByCategory.set(row.categoryId, catEntry);
  }

  if (includeBreakdowns) {
    const purchaseProviderRows = db
      .select({
        provider: purchases.provider,
        totalCents: sql<number>`coalesce(sum(${purchases.amountCents}), 0)`,
      })
      .from(purchases)
      .where(and(between(purchases.purchaseDate, from, to), ne(purchases.provider, "")))
      .groupBy(purchases.provider)
      .all();

    for (const row of purchaseProviderRows) {
      agg.purchaseByProvider!.set(row.provider, Number(row.totalCents));
    }

    const chargeProviderRows = db
      .select({
        provider: subscriptions.provider,
        totalCents: sql<number>`coalesce(sum(${charges.amountCents}), 0)`,
      })
      .from(charges)
      .innerJoin(subscriptions, eq(charges.subscriptionId, subscriptions.id))
      .where(
        and(
          between(charges.dueDate, from, to),
          inArray(charges.status, ["paid", "pending"]),
          ne(subscriptions.provider, ""),
        ),
      )
      .groupBy(subscriptions.provider)
      .all();

    for (const row of chargeProviderRows) {
      agg.chargeByProvider!.set(row.provider, Number(row.totalCents));
    }
  }

  if (granularity) {
    const purchaseBucketExpr =
      granularity === "day"
        ? purchases.purchaseDate
        : sql<string>`substr(${purchases.purchaseDate}, 1, 7)`;
    const purchaseBucketRows = db
      .select({
        bucket: purchaseBucketExpr,
        totalCents: sql<number>`coalesce(sum(${purchases.amountCents}), 0)`,
      })
      .from(purchases)
      .where(between(purchases.purchaseDate, from, to))
      .groupBy(purchaseBucketExpr)
      .all();

    for (const row of purchaseBucketRows) {
      agg.purchaseByBucket!.set(row.bucket, Number(row.totalCents));
    }

    const chargeBucketExpr =
      granularity === "day"
        ? charges.dueDate
        : sql<string>`substr(${charges.dueDate}, 1, 7)`;
    const chargeBucketRows = db
      .select({
        bucket: chargeBucketExpr,
        totalCents: sql<number>`coalesce(sum(${charges.amountCents}), 0)`,
      })
      .from(charges)
      .where(
        and(
          between(charges.dueDate, from, to),
          inArray(charges.status, ["paid", "pending"]),
        ),
      )
      .groupBy(chargeBucketExpr)
      .all();

    for (const row of chargeBucketRows) {
      agg.chargeByBucket!.set(row.bucket, Number(row.totalCents));
    }
  }

  if (to > today && activeSubscriptions.length > 0) {
    const futureFrom = from > today ? from : addDays(today, 1);
    if (futureFrom <= to) {
      const recordedFutureRows = db
        .select({
          subscriptionId: charges.subscriptionId,
          dueDate: charges.dueDate,
        })
        .from(charges)
        .where(between(charges.dueDate, futureFrom, to))
        .all();
      const recordedKeys = new Set(
        recordedFutureRows.map((r) => `${r.subscriptionId}/${r.dueDate}`),
      );
      const estimated = collectEstimatedChargesInRange({
        subscriptions: activeSubscriptions,
        from,
        to,
        today,
        recordedKeys,
      });
      mergeEstimatedChargesIntoAggregates(agg, estimated, granularity);
    }
  }

  return agg;
}

function queryTwelveMonthTrendSql(params: {
  db: FinanceDatabase;
  targetMonth: string;
  today: string;
  activeSubscriptions: ReadonlyArray<SubscriptionSummaryInput>;
}): MonthlyTrendPoint[] {
  const { db, targetMonth, today, activeSubscriptions } = params;
  const months = getRecentYearMonths(targetMonth, 12);
  const from = `${months[0]}-01`;
  const [ey, em] = months[months.length - 1].split("-").map(Number);
  const to = `${months[months.length - 1]}-${String(getDaysInMonth(ey, em)).padStart(2, "0")}`;

  const agg = queryPeriodAggregates({
    db,
    from,
    to,
    today,
    activeSubscriptions,
    granularity: "month",
    includeBreakdowns: false,
  });

  return months.map((month) => {
    const purchaseCents = agg.purchaseByBucket?.get(month) ?? 0;
    const subscriptionCents = agg.chargeByBucket?.get(month) ?? 0;
    return {
      month,
      label: `${month.slice(2, 4)}/${month.slice(5, 7)}`,
      purchaseCents,
      subscriptionCents,
      totalCents: purchaseCents + subscriptionCents,
    };
  });
}

export interface DashboardQueryInput {
  preset?: DashboardPreset;
  month?: string;
  from?: string;
  to?: string;
}

export interface DashboardPayload {
  summary: RangeDashboardSummary;
  dueSoonSubscriptions: SubscriptionItem[];
  activeMonthlyTotalCents: number;
  availableMonths: string[];
  hasAnyRecords: boolean;
}

export function getDashboardData(
  input?: string | DashboardQueryInput,
): DashboardPayload {
  const db = getDb();
  const today = getTodayDateString();
  const currentMonth = getCurrentYearMonth();

  const queryOpts: DashboardQueryInput =
    typeof input === "string"
      ? isValidYearMonth(input)
        ? { month: input }
        : { preset: "this_month" }
      : input ?? { preset: "this_month" };

  const range = resolveDashboardDateRange({
    preset: queryOpts.preset,
    month: queryOpts.month,
    from: queryOpts.from,
    to: queryOpts.to,
    referenceDate: today,
  });

  const { items: subscriptionItems, activeMonthlyTotalCents } = listSubscriptions(today);
  const activeSubscriptions = db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.status, "active"))
    .all();

  const allCategories = db
    .select({
      id: categories.id,
      name: categories.name,
      color: categories.color,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.id))
    .all();

  const budgetRows: BudgetRule[] = db
    .select({
      id: budgets.id,
      categoryId: budgets.categoryId,
      month: budgets.month,
      amountCents: budgets.amountCents,
    })
    .from(budgets)
    .all();

  const currentAgg = queryPeriodAggregates({
    db,
    from: range.from,
    to: range.to,
    today,
    activeSubscriptions,
    granularity: range.granularity,
    includeBreakdowns: true,
  });

  const momAgg = queryPeriodAggregates({
    db,
    from: range.momRange.from,
    to: range.momRange.to,
    today,
    activeSubscriptions,
  });

  const yoyAgg = queryPeriodAggregates({
    db,
    from: range.yoyRange.from,
    to: range.yoyRange.to,
    today,
    activeSubscriptions,
  });

  const monthlyTrend = range.singleMonth
    ? queryTwelveMonthTrendSql({
        db,
        targetMonth: range.singleMonth,
        today,
        activeSubscriptions,
      })
    : undefined;

  const summary = assembleRangeDashboardSummary({
    range,
    currentAgg,
    momAgg,
    yoyAgg,
    categories: allCategories,
    budgets: budgetRows,
    monthlyTrend,
    referenceDate: today,
  });

  const dueSoonSubscriptions = subscriptionItems.filter((sub) => sub.dueSoon);

  const monthSet = new Set<string>(getRecentYearMonths(currentMonth, 12));
  if (range.singleMonth) monthSet.add(range.singleMonth);
  const recordedMonths = db
    .selectDistinct({ month: sql<string>`substr(${charges.dueDate}, 1, 7)` })
    .from(charges)
    .union(db.selectDistinct({ month: sql<string>`substr(${purchases.purchaseDate}, 1, 7)` }).from(purchases))
    .all();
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

export interface AnnualPayload {
  summary: AnnualSummary;
  availableYears: number[];
}

export function getAnnualData(requestedYear?: number): AnnualPayload {
  const db = getDb();
  const today = getTodayDateString();
  const currentYear = Number(today.slice(0, 4));
  const year =
    requestedYear && Number.isInteger(requestedYear) && requestedYear >= 1970 && requestedYear <= 2100
      ? requestedYear
      : currentYear;

  syncCharges(db, today);

  const allCategories = db
    .select({
      id: categories.id,
      name: categories.name,
      color: categories.color,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.id))
    .all();

  const activeSubscriptions = db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.status, "active"))
    .all();

  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const prevFrom = `${year - 1}-01-01`;
  const prevTo = `${year - 1}-12-31`;

  const currentAgg = queryPeriodAggregates({
    db,
    from,
    to,
    today,
    activeSubscriptions,
    granularity: "month",
    includeBreakdowns: true,
  });

  const prevAgg = queryPeriodAggregates({
    db,
    from: prevFrom,
    to: prevTo,
    today,
    activeSubscriptions,
  });
  const previousYearTotalCents =
    prevAgg.purchaseTotalCents +
    prevAgg.chargePaidCents +
    prevAgg.chargePendingCents +
    prevAgg.chargeEstimatedCents;

  const topPurchases: AnnualTopPurchaseItem[] = db
    .select({
      id: purchases.id,
      name: purchases.name,
      amountCents: purchases.amountCents,
      purchaseDate: purchases.purchaseDate,
      categoryId: purchases.categoryId,
      categoryName: categories.name,
      categoryColor: categories.color,
      provider: purchases.provider,
      channel: purchases.channel,
    })
    .from(purchases)
    .innerJoin(categories, eq(purchases.categoryId, categories.id))
    .where(between(purchases.purchaseDate, from, to))
    .orderBy(desc(purchases.amountCents), desc(purchases.purchaseDate), desc(purchases.id))
    .limit(10)
    .all();

  const summary = assembleAnnualSummary({
    year,
    currentAgg,
    previousYearTotalCents,
    topPurchases,
    categories: allCategories,
    referenceDate: today,
  });

  const yearSet = new Set<number>([currentYear, year]);
  const recordedYears = db
    .selectDistinct({ year: sql<string>`substr(${charges.dueDate}, 1, 4)` })
    .from(charges)
    .union(db.selectDistinct({ year: sql<string>`substr(${purchases.purchaseDate}, 1, 4)` }).from(purchases))
    .all();
  for (const row of recordedYears) {
    const parsed = Number(row.year);
    if (Number.isInteger(parsed) && parsed >= 1970 && parsed <= 2100) {
      yearSet.add(parsed);
    }
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  return {
    summary,
    availableYears,
  };
}
