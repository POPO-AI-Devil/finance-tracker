import {
  calculateDualBudgetStatus,
  getRemainingDaysInPeriod,
  getYearMonthsInRange,
  resolveBudgetsForDateRange,
  type BudgetDualStatus,
  type BudgetRule,
} from "./budgets";
import {
  addDays,
  addYearsAnchored,
  diffCalendarDays,
  dueDates,
  formatDateParts,
  getDaysInMonth,
  getTodayDateString,
  isValidDateString,
  isValidYearMonth,
  shiftYearMonth,
  type CategorySummaryInput,
  type MonthlyTrendPoint,
  type PurchaseSummaryInput,
  type SubscriptionSummaryInput,
} from "./finance";

export type DashboardPreset =
  | "this_month"
  | "last_month"
  | "this_year"
  | "last_year"
  | "last_12_months"
  | "custom";

export type TrendGranularity = "day" | "month";

export interface DateRangePair {
  from: string;
  to: string;
}

export interface ResolvedDateRange {
  preset: DashboardPreset;
  from: string;
  to: string;
  label: string;
  granularity: TrendGranularity;
  singleMonth: string | null;
  isIncompleteMonth: boolean;
  momRange: DateRangePair;
  yoyRange: DateRangePair;
}

export interface ComparisonMetric {
  currentCents: number;
  baselineCents: number;
  deltaCents: number;
  changePercent: number | null;
  displayPercent: string;
}

export interface DualPeriodComparison {
  mom: ComparisonMetric;
  yoy: ComparisonMetric;
}

export interface TrendBucketPoint {
  key: string;
  label: string;
  purchaseCents: number;
  subscriptionCents: number;
  totalCents: number;
}

export interface CategoryRangeBreakdownItem {
  categoryId: number;
  categoryName: string;
  color: string;
  purchaseCents: number;
  subscriptionCents: number;
  subscriptionPaidCents: number;
  subscriptionPendingCents: number;
  subscriptionEstimatedCents: number;
  totalCents: number;
  percentage: number;
  comparison: DualPeriodComparison;
  budget: BudgetDualStatus | null;
}

export interface RangeDashboardSummary {
  month: string;
  range: ResolvedDateRange;
  isIncompleteMonth: boolean;
  purchaseTotalCents: number;
  purchaseCount: number;
  subscriptionTotalCents: number;
  subscriptionTotals: Record<"pending" | "paid" | "estimated", number>;
  dueSubscriptionCount: number;
  totalCents: number;
  previousMonthTotalCents: number;
  budget: BudgetDualStatus | null;
  comparisons: {
    total: DualPeriodComparison;
    purchase: DualPeriodComparison;
    subscription: DualPeriodComparison;
  };
  providerBreakdown: { provider: string; totalCents: number }[];
  categoryBreakdown: CategoryRangeBreakdownItem[];
  typeBreakdown: {
    purchaseCents: number;
    subscriptionCents: number;
    purchasePercentage: number;
    subscriptionPercentage: number;
  };
  trend: TrendBucketPoint[];
  trendGranularity: TrendGranularity;
  monthlyTrend: MonthlyTrendPoint[];
}

export interface AnnualCategoryRankItem {
  rank: number;
  categoryId: number;
  categoryName: string;
  color: string;
  purchaseCents: number;
  subscriptionCents: number;
  totalCents: number;
  percentage: number;
}

export interface AnnualProviderRankItem {
  rank: number;
  provider: string;
  purchaseCents: number;
  subscriptionCents: number;
  totalCents: number;
  percentage: number;
}

export interface AnnualTopPurchaseItem {
  id: number;
  name: string;
  amountCents: number;
  purchaseDate: string;
  categoryId: number;
  categoryName: string;
  categoryColor: string;
  provider: string;
  channel: string;
}

export interface AnnualSummary {
  year: number;
  from: string;
  to: string;
  isIncompleteYear: boolean;
  totalCents: number;
  previousYearTotalCents: number;
  yearOverYear: ComparisonMetric;
  purchaseTotalCents: number;
  purchaseCount: number;
  subscriptionTotalCents: number;
  subscriptionPaidTotalCents: number;
  subscriptionTotals: Record<"paid" | "pending" | "estimated", number>;
  monthlyTrend: MonthlyTrendPoint[];
  categoryRanking: AnnualCategoryRankItem[];
  providerRanking: AnnualProviderRankItem[];
  topPurchases: AnnualTopPurchaseItem[];
}

export interface PeriodAggregates {
  purchaseTotalCents: number;
  purchaseCount: number;
  purchaseByCategory: Map<number, number>;
  purchaseByProvider?: Map<string, number>;
  purchaseByBucket?: Map<string, number>;
  chargePaidCents: number;
  chargePendingCents: number;
  chargeEstimatedCents: number;
  chargeCount: number;
  chargeByCategory: Map<number, { paid: number; pending: number; estimated: number }>;
  chargeByProvider?: Map<string, number>;
  chargeByBucket?: Map<string, number>;
}

export interface ChargeInputRecord {
  subscriptionId: number;
  dueDate: string;
  status: "pending" | "paid" | "skipped";
  amountCents: number;
}

function lastDayOfMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  return formatDateParts(y, m, getDaysInMonth(y, m));
}

function formatMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  return `${y} 年 ${m} 月`;
}

function roundPercent(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  const val = Math.round((numerator / denominator) * 1000) / 10;
  return Object.is(val, -0) ? 0 : val;
}

export function isFullCalendarMonthRange(from: string, to: string): string | null {
  if (!isValidDateString(from) || !isValidDateString(to) || from > to) return null;
  const fromMonth = from.slice(0, 7);
  const toMonth = to.slice(0, 7);
  if (fromMonth !== toMonth) return null;
  if (from === `${fromMonth}-01` && to === lastDayOfMonth(toMonth)) {
    return fromMonth;
  }
  return null;
}

export function isFullCalendarMonthsAligned(from: string, to: string): boolean {
  if (!isValidDateString(from) || !isValidDateString(to) || from > to) return false;
  const fromMonth = from.slice(0, 7);
  const toMonth = to.slice(0, 7);
  return from === `${fromMonth}-01` && to === lastDayOfMonth(toMonth);
}

/**
 * Returns true if the target range extends into or beyond the current reference date,
 * indicating that the current month / period has not yet concluded.
 */
export function isIncompleteMonthRange(
  from: string,
  to: string,
  referenceDate: string = getTodayDateString(),
): boolean {
  if (!isValidDateString(from) || !isValidDateString(to) || !isValidDateString(referenceDate)) {
    throw new Error("Invalid date input");
  }
  return to >= referenceDate;
}

/**
 * Computes comparison ranges for MoM/PoP (previous equal-length interval or aligned
 * calendar months) and YoY (same period one year prior).
 */
export function getComparisonRanges(
  from: string,
  to: string,
): { mom: DateRangePair; yoy: DateRangePair } {
  if (!isValidDateString(from) || !isValidDateString(to) || from > to) {
    throw new Error(`Invalid date range: ${from}..${to}`);
  }

  if (isFullCalendarMonthsAligned(from, to)) {
    const startMonth = from.slice(0, 7);
    const endMonth = to.slice(0, 7);
    const [sy, sm] = startMonth.split("-").map(Number);
    const [ey, em] = endMonth.split("-").map(Number);
    const monthsSpan = (ey - sy) * 12 + (em - sm) + 1;

    const momStartMonth = shiftYearMonth(startMonth, -monthsSpan);
    const momEndMonth = shiftYearMonth(endMonth, -monthsSpan);
    const yoyStartMonth = shiftYearMonth(startMonth, -12);
    const yoyEndMonth = shiftYearMonth(endMonth, -12);

    return {
      mom: { from: `${momStartMonth}-01`, to: lastDayOfMonth(momEndMonth) },
      yoy: { from: `${yoyStartMonth}-01`, to: lastDayOfMonth(yoyEndMonth) },
    };
  }

  const days = diffCalendarDays(from, to) + 1;
  return {
    mom: {
      from: addDays(from, -days),
      to: addDays(from, -1),
    },
    yoy: {
      from: addYearsAnchored(from, -1),
      to: addYearsAnchored(to, -1),
    },
  };
}

export function resolveDashboardDateRange(params: {
  preset?: DashboardPreset;
  month?: string;
  from?: string;
  to?: string;
  referenceDate?: string;
}): ResolvedDateRange {
  const today = params.referenceDate ?? getTodayDateString();
  if (!isValidDateString(today)) {
    throw new Error(`Invalid referenceDate: ${today}`);
  }
  const currentMonth = today.slice(0, 7);
  const currentYear = Number(today.slice(0, 4));

  let preset: DashboardPreset = params.preset ?? "this_month";
  let from: string;
  let to: string;
  let label: string;

  if (params.from && params.to) {
    if (!isValidDateString(params.from) || !isValidDateString(params.to) || params.from > params.to) {
      throw new Error("Invalid custom date range");
    }
    preset = "custom";
    from = params.from;
    to = params.to;
    const exactMonth = isFullCalendarMonthRange(from, to);
    label = exactMonth ? formatMonthLabel(exactMonth) : `${from} 至 ${to}`;
  } else if (params.month && !params.preset) {
    if (!isValidYearMonth(params.month)) {
      throw new Error(`Invalid month: ${params.month}`);
    }
    from = `${params.month}-01`;
    to = lastDayOfMonth(params.month);
    const lastMonth = shiftYearMonth(currentMonth, -1);
    preset =
      params.month === currentMonth
        ? "this_month"
        : params.month === lastMonth
          ? "last_month"
          : "custom";
    label = formatMonthLabel(params.month);
  } else {
    switch (preset) {
      case "last_month": {
        const lastMonth = shiftYearMonth(currentMonth, -1);
        from = `${lastMonth}-01`;
        to = lastDayOfMonth(lastMonth);
        label = formatMonthLabel(lastMonth);
        break;
      }
      case "this_year": {
        from = `${currentYear}-01-01`;
        to = `${currentYear}-12-31`;
        label = `${currentYear} 年`;
        break;
      }
      case "last_year": {
        const lastYear = currentYear - 1;
        from = `${lastYear}-01-01`;
        to = `${lastYear}-12-31`;
        label = `${lastYear} 年`;
        break;
      }
      case "last_12_months": {
        const startMonth = shiftYearMonth(currentMonth, -11);
        from = `${startMonth}-01`;
        to = lastDayOfMonth(currentMonth);
        label = `最近 12 个月（${startMonth} 至 ${currentMonth}）`;
        break;
      }
      case "this_month":
      default: {
        preset = "this_month";
        from = `${currentMonth}-01`;
        to = lastDayOfMonth(currentMonth);
        label = formatMonthLabel(currentMonth);
        break;
      }
    }
  }

  const singleMonth = isFullCalendarMonthRange(from, to);
  const days = diffCalendarDays(from, to) + 1;
  const granularity: TrendGranularity = singleMonth !== null || days <= 45 ? "day" : "month";
  const { mom, yoy } = getComparisonRanges(from, to);

  return {
    preset,
    from,
    to,
    label,
    granularity,
    singleMonth,
    isIncompleteMonth: isIncompleteMonthRange(from, to, today),
    momRange: mom,
    yoyRange: yoy,
  };
}

/**
 * Calculates period-over-period or year-over-year comparison metric.
 * Returns null percentage and "—" when baseline is 0 (never Infinity/NaN).
 */
export function calculateComparison(
  currentCents: number,
  baselineCents: number,
): ComparisonMetric {
  const deltaCents = currentCents - baselineCents;
  if (baselineCents === 0) {
    return {
      currentCents,
      baselineCents,
      deltaCents,
      changePercent: null,
      displayPercent: "—",
    };
  }
  const rawPct = Math.round((deltaCents / baselineCents) * 1000) / 10;
  const changePercent = Object.is(rawPct, -0) ? 0 : rawPct;
  const sign = changePercent > 0 ? "+" : "";
  return {
    currentCents,
    baselineCents,
    deltaCents,
    changePercent,
    displayPercent: `${sign}${changePercent}%`,
  };
}

export function calculateDualComparison(
  currentCents: number,
  momBaselineCents: number,
  yoyBaselineCents: number,
): DualPeriodComparison {
  return {
    mom: calculateComparison(currentCents, momBaselineCents),
    yoy: calculateComparison(currentCents, yoyBaselineCents),
  };
}

/**
 * Projects future estimated subscription charges strictly after `today` up to `to`.
 * Skips any (subscriptionId, dueDate) already present in `recordedKeys`.
 */
export function collectEstimatedChargesInRange<T extends SubscriptionSummaryInput>(params: {
  subscriptions: ReadonlyArray<T>;
  from: string;
  to: string;
  today: string;
  recordedKeys?: ReadonlySet<string>;
}): Array<{ sub: T; dueDate: string; amountCents: number }> {
  const { subscriptions, from, to, today, recordedKeys } = params;
  if (to <= today) return [];
  const futureFrom = from > today ? from : addDays(today, 1);
  if (futureFrom > to) return [];

  const events: Array<{ sub: T; dueDate: string; amountCents: number }> = [];
  for (const sub of subscriptions) {
    if (sub.status !== "active") continue;
    let startFrom = futureFrom;
    if (sub.autoRenew !== false && startFrom < sub.nextBillingDate) {
      startFrom = sub.nextBillingDate;
    }
    for (const dueDate of dueDates(sub, startFrom, to)) {
      if (recordedKeys?.has(`${sub.id}/${dueDate}`)) continue;
      events.push({ sub, dueDate, amountCents: sub.amountCents });
    }
  }
  return events;
}

export function createEmptyPeriodAggregates(): PeriodAggregates {
  return {
    purchaseTotalCents: 0,
    purchaseCount: 0,
    purchaseByCategory: new Map(),
    purchaseByProvider: new Map(),
    purchaseByBucket: new Map(),
    chargePaidCents: 0,
    chargePendingCents: 0,
    chargeEstimatedCents: 0,
    chargeCount: 0,
    chargeByCategory: new Map(),
    chargeByProvider: new Map(),
    chargeByBucket: new Map(),
  };
}

export function mergeEstimatedChargesIntoAggregates(
  agg: PeriodAggregates,
  estimatedEvents: ReadonlyArray<{
    sub: SubscriptionSummaryInput;
    dueDate: string;
    amountCents: number;
  }>,
  granularity?: TrendGranularity,
): void {
  for (const { sub, dueDate, amountCents } of estimatedEvents) {
    agg.chargeEstimatedCents += amountCents;
    agg.chargeCount += 1;

    const catEntry = agg.chargeByCategory.get(sub.categoryId) ?? {
      paid: 0,
      pending: 0,
      estimated: 0,
    };
    catEntry.estimated += amountCents;
    agg.chargeByCategory.set(sub.categoryId, catEntry);

    if (sub.provider && agg.chargeByProvider) {
      agg.chargeByProvider.set(
        sub.provider,
        (agg.chargeByProvider.get(sub.provider) ?? 0) + amountCents,
      );
    }

    if (granularity && agg.chargeByBucket) {
      const key = granularity === "day" ? dueDate : dueDate.slice(0, 7);
      agg.chargeByBucket.set(key, (agg.chargeByBucket.get(key) ?? 0) + amountCents);
    }
  }
}

export function enumerateCalendarDaysInRange(from: string, to: string): string[] {
  if (!isValidDateString(from) || !isValidDateString(to) || from > to) {
    throw new Error(`Invalid date range: ${from}..${to}`);
  }
  const days: string[] = [];
  let cursor = from;
  while (cursor <= to) {
    days.push(cursor);
    if (cursor === to) break;
    cursor = addDays(cursor, 1);
  }
  return days;
}

function getAggCategoryTotal(agg: PeriodAggregates, categoryId: number): number {
  const purchase = agg.purchaseByCategory.get(categoryId) ?? 0;
  const sub = agg.chargeByCategory.get(categoryId);
  const subTotal = sub ? sub.paid + sub.pending + sub.estimated : 0;
  return purchase + subTotal;
}

export function assembleRangeDashboardSummary(params: {
  range: ResolvedDateRange;
  currentAgg: PeriodAggregates;
  momAgg: PeriodAggregates;
  yoyAgg: PeriodAggregates;
  categories: ReadonlyArray<CategorySummaryInput>;
  budgets: ReadonlyArray<BudgetRule>;
  monthlyTrend?: MonthlyTrendPoint[];
  referenceDate?: string;
}): RangeDashboardSummary {
  const {
    range,
    currentAgg,
    momAgg,
    yoyAgg,
    categories,
    budgets,
    referenceDate = getTodayDateString(),
  } = params;

  const purchaseTotalCents = currentAgg.purchaseTotalCents;
  const subscriptionTotals = {
    paid: currentAgg.chargePaidCents,
    pending: currentAgg.chargePendingCents,
    estimated: currentAgg.chargeEstimatedCents,
  };
  const subscriptionTotalCents =
    subscriptionTotals.paid + subscriptionTotals.pending + subscriptionTotals.estimated;
  const totalCents = purchaseTotalCents + subscriptionTotalCents;

  const momPurchaseCents = momAgg.purchaseTotalCents;
  const momSubscriptionCents =
    momAgg.chargePaidCents + momAgg.chargePendingCents + momAgg.chargeEstimatedCents;
  const momTotalCents = momPurchaseCents + momSubscriptionCents;

  const yoyPurchaseCents = yoyAgg.purchaseTotalCents;
  const yoySubscriptionCents =
    yoyAgg.chargePaidCents + yoyAgg.chargePendingCents + yoyAgg.chargeEstimatedCents;
  const yoyTotalCents = yoyPurchaseCents + yoySubscriptionCents;

  const remainingDays = getRemainingDaysInPeriod(range.from, range.to, referenceDate);

  const resolvedTotalBudget = resolveBudgetsForDateRange(
    budgets,
    null,
    range.from,
    range.to,
  );
  const budget = resolvedTotalBudget
    ? calculateDualBudgetStatus({
        budgetCents: resolvedTotalBudget.amountCents,
        source: resolvedTotalBudget.source,
        purchaseCents: purchaseTotalCents,
        subscriptionPaidCents: subscriptionTotals.paid,
        subscriptionPendingCents: subscriptionTotals.pending,
        subscriptionEstimatedCents: subscriptionTotals.estimated,
        remainingDays,
      })
    : null;

  const categoryMap = new Map<number, CategorySummaryInput>();
  for (const cat of categories) {
    categoryMap.set(cat.id, cat);
  }

  const candidateCategoryIds = new Set<number>();
  for (const id of currentAgg.purchaseByCategory.keys()) candidateCategoryIds.add(id);
  for (const id of currentAgg.chargeByCategory.keys()) candidateCategoryIds.add(id);
  for (const rule of budgets) {
    if (rule.categoryId !== null) candidateCategoryIds.add(rule.categoryId);
  }

  const categoryBreakdown: CategoryRangeBreakdownItem[] = [];
  for (const categoryId of candidateCategoryIds) {
    const cat = categoryMap.get(categoryId);
    const purchaseCents = currentAgg.purchaseByCategory.get(categoryId) ?? 0;
    const subParts = currentAgg.chargeByCategory.get(categoryId) ?? {
      paid: 0,
      pending: 0,
      estimated: 0,
    };
    const subCents = subParts.paid + subParts.pending + subParts.estimated;
    const catTotalCents = purchaseCents + subCents;

    const resolvedCatBudget = resolveBudgetsForDateRange(
      budgets,
      categoryId,
      range.from,
      range.to,
    );
    const catBudgetStatus = resolvedCatBudget
      ? calculateDualBudgetStatus({
          budgetCents: resolvedCatBudget.amountCents,
          source: resolvedCatBudget.source,
          purchaseCents,
          subscriptionPaidCents: subParts.paid,
          subscriptionPendingCents: subParts.pending,
          subscriptionEstimatedCents: subParts.estimated,
          remainingDays,
        })
      : null;

    if (catTotalCents <= 0 && !catBudgetStatus) continue;

    categoryBreakdown.push({
      categoryId,
      categoryName: cat?.name ?? "未分类",
      color: cat?.color ?? "#64748b",
      purchaseCents,
      subscriptionCents: subCents,
      subscriptionPaidCents: subParts.paid,
      subscriptionPendingCents: subParts.pending,
      subscriptionEstimatedCents: subParts.estimated,
      totalCents: catTotalCents,
      percentage: roundPercent(catTotalCents, totalCents),
      comparison: calculateDualComparison(
        catTotalCents,
        getAggCategoryTotal(momAgg, categoryId),
        getAggCategoryTotal(yoyAgg, categoryId),
      ),
      budget: catBudgetStatus,
    });
  }

  categoryBreakdown.sort((a, b) => {
    if (b.totalCents !== a.totalCents) return b.totalCents - a.totalCents;
    const bBudget = b.budget?.budgetCents ?? 0;
    const aBudget = a.budget?.budgetCents ?? 0;
    if (bBudget !== aBudget) return bBudget - aBudget;
    return a.categoryId - b.categoryId;
  });

  const providerTotals = new Map<string, number>();
  for (const [provider, amount] of currentAgg.purchaseByProvider ?? []) {
    if (provider) providerTotals.set(provider, (providerTotals.get(provider) ?? 0) + amount);
  }
  for (const [provider, amount] of currentAgg.chargeByProvider ?? []) {
    if (provider) providerTotals.set(provider, (providerTotals.get(provider) ?? 0) + amount);
  }
  const providerBreakdown = Array.from(providerTotals, ([provider, cents]) => ({
    provider,
    totalCents: cents,
  }))
    .sort((a, b) => b.totalCents - a.totalCents)
    .slice(0, 10);

  const trend: TrendBucketPoint[] =
    range.granularity === "day"
      ? enumerateCalendarDaysInRange(range.from, range.to).map((day) => {
          const p = currentAgg.purchaseByBucket?.get(day) ?? 0;
          const s = currentAgg.chargeByBucket?.get(day) ?? 0;
          return {
            key: day,
            label: `${day.slice(5, 7)}/${day.slice(8, 10)}`,
            purchaseCents: p,
            subscriptionCents: s,
            totalCents: p + s,
          };
        })
      : getYearMonthsInRange(range.from, range.to).map((month) => {
          const p = currentAgg.purchaseByBucket?.get(month) ?? 0;
          const s = currentAgg.chargeByBucket?.get(month) ?? 0;
          return {
            key: month,
            label: `${month.slice(2, 4)}/${month.slice(5, 7)}`,
            purchaseCents: p,
            subscriptionCents: s,
            totalCents: p + s,
          };
        });

  const fallbackMonthlyTrend: MonthlyTrendPoint[] =
    params.monthlyTrend ??
    getYearMonthsInRange(range.from, range.to).map((month) => {
      const p = currentAgg.purchaseByBucket?.get(month) ?? 0;
      const s = currentAgg.chargeByBucket?.get(month) ?? 0;
      return {
        month,
        label: `${month.slice(2, 4)}/${month.slice(5, 7)}`,
        purchaseCents: p,
        subscriptionCents: s,
        totalCents: p + s,
      };
    });

  return {
    month: range.singleMonth ?? range.to.slice(0, 7),
    range,
    isIncompleteMonth: range.isIncompleteMonth,
    purchaseTotalCents,
    purchaseCount: currentAgg.purchaseCount,
    subscriptionTotalCents,
    subscriptionTotals,
    dueSubscriptionCount: currentAgg.chargeCount,
    totalCents,
    previousMonthTotalCents: momTotalCents,
    budget,
    comparisons: {
      total: calculateDualComparison(totalCents, momTotalCents, yoyTotalCents),
      purchase: calculateDualComparison(purchaseTotalCents, momPurchaseCents, yoyPurchaseCents),
      subscription: calculateDualComparison(
        subscriptionTotalCents,
        momSubscriptionCents,
        yoySubscriptionCents,
      ),
    },
    providerBreakdown,
    categoryBreakdown,
    typeBreakdown: {
      purchaseCents: purchaseTotalCents,
      subscriptionCents: subscriptionTotalCents,
      purchasePercentage: roundPercent(purchaseTotalCents, totalCents),
      subscriptionPercentage: roundPercent(subscriptionTotalCents, totalCents),
    },
    trend,
    trendGranularity: range.granularity,
    monthlyTrend: fallbackMonthlyTrend,
  };
}

/**
 * Pure in-memory aggregation helper for testing date-range stats, budgets, and comparisons
 * without database dependencies.
 */
export function aggregatePeriodInMemory(params: {
  from: string;
  to: string;
  today: string;
  purchases: ReadonlyArray<PurchaseSummaryInput>;
  charges?: ReadonlyArray<ChargeInputRecord>;
  subscriptions: ReadonlyArray<SubscriptionSummaryInput>;
  granularity?: TrendGranularity;
}): PeriodAggregates {
  const { from, to, today, purchases, charges, subscriptions, granularity } = params;
  const agg = createEmptyPeriodAggregates();
  const subById = new Map(subscriptions.map((s) => [s.id, s]));
  const recordedKeys = new Set<string>();

  for (const p of purchases) {
    if (p.purchaseDate < from || p.purchaseDate > to) continue;
    agg.purchaseTotalCents += p.amountCents;
    agg.purchaseCount += 1;
    agg.purchaseByCategory.set(
      p.categoryId,
      (agg.purchaseByCategory.get(p.categoryId) ?? 0) + p.amountCents,
    );
    if (p.provider) {
      agg.purchaseByProvider!.set(
        p.provider,
        (agg.purchaseByProvider!.get(p.provider) ?? 0) + p.amountCents,
      );
    }
    if (granularity) {
      const bucket = granularity === "day" ? p.purchaseDate : p.purchaseDate.slice(0, 7);
      agg.purchaseByBucket!.set(bucket, (agg.purchaseByBucket!.get(bucket) ?? 0) + p.amountCents);
    }
  }

  for (const c of charges ?? []) {
    if (c.dueDate < from || c.dueDate > to) continue;
    const sub = subById.get(c.subscriptionId);
    if (!sub) continue;
    recordedKeys.add(`${c.subscriptionId}/${c.dueDate}`);
    if (c.status === "skipped") continue;

    if (c.status === "paid") agg.chargePaidCents += c.amountCents;
    else agg.chargePendingCents += c.amountCents;
    agg.chargeCount += 1;

    const catEntry = agg.chargeByCategory.get(sub.categoryId) ?? {
      paid: 0,
      pending: 0,
      estimated: 0,
    };
    catEntry[c.status] += c.amountCents;
    agg.chargeByCategory.set(sub.categoryId, catEntry);

    if (sub.provider) {
      agg.chargeByProvider!.set(
        sub.provider,
        (agg.chargeByProvider!.get(sub.provider) ?? 0) + c.amountCents,
      );
    }
    if (granularity) {
      const bucket = granularity === "day" ? c.dueDate : c.dueDate.slice(0, 7);
      agg.chargeByBucket!.set(bucket, (agg.chargeByBucket!.get(bucket) ?? 0) + c.amountCents);
    }
  }

  const estimated = collectEstimatedChargesInRange({
    subscriptions,
    from,
    to,
    today,
    recordedKeys,
  });
  mergeEstimatedChargesIntoAggregates(agg, estimated, granularity);

  return agg;
}

export function calculateDateRangeSummary(params: {
  preset?: DashboardPreset;
  month?: string;
  from?: string;
  to?: string;
  purchases: ReadonlyArray<PurchaseSummaryInput>;
  charges?: ReadonlyArray<ChargeInputRecord>;
  subscriptions: ReadonlyArray<SubscriptionSummaryInput>;
  categories: ReadonlyArray<CategorySummaryInput>;
  budgets?: ReadonlyArray<BudgetRule>;
  referenceDate?: string;
}): RangeDashboardSummary {
  const referenceDate = params.referenceDate ?? getTodayDateString();
  const range = resolveDashboardDateRange({
    preset: params.preset,
    month: params.month,
    from: params.from,
    to: params.to,
    referenceDate,
  });

  const currentAgg = aggregatePeriodInMemory({
    from: range.from,
    to: range.to,
    today: referenceDate,
    purchases: params.purchases,
    charges: params.charges,
    subscriptions: params.subscriptions,
    granularity: range.granularity,
  });
  const momAgg = aggregatePeriodInMemory({
    from: range.momRange.from,
    to: range.momRange.to,
    today: referenceDate,
    purchases: params.purchases,
    charges: params.charges,
    subscriptions: params.subscriptions,
  });
  const yoyAgg = aggregatePeriodInMemory({
    from: range.yoyRange.from,
    to: range.yoyRange.to,
    today: referenceDate,
    purchases: params.purchases,
    charges: params.charges,
    subscriptions: params.subscriptions,
  });

  return assembleRangeDashboardSummary({
    range,
    currentAgg,
    momAgg,
    yoyAgg,
    categories: params.categories,
    budgets: params.budgets ?? [],
    referenceDate,
  });
}

export function assembleAnnualSummary(params: {
  year: number;
  currentAgg: PeriodAggregates;
  previousYearTotalCents: number;
  topPurchases: AnnualTopPurchaseItem[];
  categories: ReadonlyArray<CategorySummaryInput>;
  referenceDate?: string;
}): AnnualSummary {
  const {
    year,
    currentAgg,
    previousYearTotalCents,
    topPurchases,
    categories,
    referenceDate = getTodayDateString(),
  } = params;

  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const subscriptionTotals = {
    paid: currentAgg.chargePaidCents,
    pending: currentAgg.chargePendingCents,
    estimated: currentAgg.chargeEstimatedCents,
  };
  const subscriptionTotalCents =
    subscriptionTotals.paid + subscriptionTotals.pending + subscriptionTotals.estimated;
  const purchaseTotalCents = currentAgg.purchaseTotalCents;
  const totalCents = purchaseTotalCents + subscriptionTotalCents;

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const catIds = new Set<number>([
    ...currentAgg.purchaseByCategory.keys(),
    ...currentAgg.chargeByCategory.keys(),
  ]);
  const categoryRankingRaw = Array.from(catIds)
    .map((categoryId) => {
      const cat = categoryMap.get(categoryId);
      const purchaseCents = currentAgg.purchaseByCategory.get(categoryId) ?? 0;
      const subParts = currentAgg.chargeByCategory.get(categoryId);
      const subscriptionCents = subParts
        ? subParts.paid + subParts.pending + subParts.estimated
        : 0;
      const catTotal = purchaseCents + subscriptionCents;
      return {
        categoryId,
        categoryName: cat?.name ?? "未分类",
        color: cat?.color ?? "#64748b",
        purchaseCents,
        subscriptionCents,
        totalCents: catTotal,
        percentage: roundPercent(catTotal, totalCents),
      };
    })
    .filter((item) => item.totalCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents);

  const categoryRanking: AnnualCategoryRankItem[] = categoryRankingRaw.map((item, idx) => ({
    rank: idx + 1,
    ...item,
  }));

  const providerSet = new Set<string>([
    ...(currentAgg.purchaseByProvider?.keys() ?? []),
    ...(currentAgg.chargeByProvider?.keys() ?? []),
  ]);
  const providerRankingRaw = Array.from(providerSet)
    .filter(Boolean)
    .map((provider) => {
      const purchaseCents = currentAgg.purchaseByProvider?.get(provider) ?? 0;
      const subscriptionCents = currentAgg.chargeByProvider?.get(provider) ?? 0;
      const provTotal = purchaseCents + subscriptionCents;
      return {
        provider,
        purchaseCents,
        subscriptionCents,
        totalCents: provTotal,
        percentage: roundPercent(provTotal, totalCents),
      };
    })
    .filter((item) => item.totalCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents)
    .slice(0, 20);

  const providerRanking: AnnualProviderRankItem[] = providerRankingRaw.map((item, idx) => ({
    rank: idx + 1,
    ...item,
  }));

  const monthlyTrend: MonthlyTrendPoint[] = Array.from({ length: 12 }, (_, idx) => {
    const monthNum = String(idx + 1).padStart(2, "0");
    const month = `${year}-${monthNum}`;
    const p = currentAgg.purchaseByBucket?.get(month) ?? 0;
    const s = currentAgg.chargeByBucket?.get(month) ?? 0;
    return {
      month,
      label: `${idx + 1}月`,
      purchaseCents: p,
      subscriptionCents: s,
      totalCents: p + s,
    };
  });

  return {
    year,
    from,
    to,
    isIncompleteYear: to >= referenceDate,
    totalCents,
    previousYearTotalCents,
    yearOverYear: calculateComparison(totalCents, previousYearTotalCents),
    purchaseTotalCents,
    purchaseCount: currentAgg.purchaseCount,
    subscriptionTotalCents,
    subscriptionPaidTotalCents: subscriptionTotals.paid,
    subscriptionTotals,
    monthlyTrend,
    categoryRanking,
    providerRanking,
    topPurchases,
  };
}

export function calculateAnnualSummary(params: {
  year: number;
  purchases: ReadonlyArray<
    PurchaseSummaryInput & { name?: string; channel?: string }
  >;
  charges?: ReadonlyArray<ChargeInputRecord>;
  subscriptions: ReadonlyArray<SubscriptionSummaryInput>;
  categories: ReadonlyArray<CategorySummaryInput>;
  referenceDate?: string;
}): AnnualSummary {
  const referenceDate = params.referenceDate ?? getTodayDateString();
  const from = `${params.year}-01-01`;
  const to = `${params.year}-12-31`;
  const prevFrom = `${params.year - 1}-01-01`;
  const prevTo = `${params.year - 1}-12-31`;

  const currentAgg = aggregatePeriodInMemory({
    from,
    to,
    today: referenceDate,
    purchases: params.purchases,
    charges: params.charges,
    subscriptions: params.subscriptions,
    granularity: "month",
  });
  const prevAgg = aggregatePeriodInMemory({
    from: prevFrom,
    to: prevTo,
    today: referenceDate,
    purchases: params.purchases,
    charges: params.charges,
    subscriptions: params.subscriptions,
  });

  const catMap = new Map(params.categories.map((c) => [c.id, c]));
  const topPurchases: AnnualTopPurchaseItem[] = params.purchases
    .filter((p) => p.purchaseDate >= from && p.purchaseDate <= to)
    .sort((a, b) => {
      if (b.amountCents !== a.amountCents) return b.amountCents - a.amountCents;
      if (b.purchaseDate !== a.purchaseDate) return b.purchaseDate.localeCompare(a.purchaseDate);
      return b.id - a.id;
    })
    .slice(0, 10)
    .map((p) => {
      const cat = catMap.get(p.categoryId);
      return {
        id: p.id,
        name: p.name ?? "",
        amountCents: p.amountCents,
        purchaseDate: p.purchaseDate,
        categoryId: p.categoryId,
        categoryName: cat?.name ?? "未分类",
        categoryColor: cat?.color ?? "#64748b",
        provider: p.provider ?? "",
        channel: p.channel ?? "",
      };
    });

  const previousYearTotalCents =
    prevAgg.purchaseTotalCents +
    prevAgg.chargePaidCents +
    prevAgg.chargePendingCents +
    prevAgg.chargeEstimatedCents;

  return assembleAnnualSummary({
    year: params.year,
    currentAgg,
    previousYearTotalCents,
    topPurchases,
    categories: params.categories,
    referenceDate,
  });
}
