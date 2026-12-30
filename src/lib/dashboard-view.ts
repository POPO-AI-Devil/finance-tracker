import type { BudgetAlertLevel, BudgetDualStatus } from "./budgets";
import { formatCentsToYuan } from "./finance";
import type { SubscriptionItem } from "./queries";
import type { ComparisonMetric, ResolvedDateRange, TrendBucketPoint } from "./stats";

export type BudgetBasis = "paid" | "estimated";
export type TrendChartMode = "total" | "stack";
export type DashboardInsightTab = "categories" | "providers" | "composition";

export interface BudgetHealthSegments {
  purchaseWidthPct: number;
  subPaidWidthPct: number;
  subEstimatedWidthPct: number;
  purchaseSharePct: number;
  subPaidSharePct: number;
  subEstimatedSharePct: number;
  overspent: boolean;
}

export function roundOneDecimal(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Computes both share percentages (against budgetCents or totalCents) and
 * visual progress bar segment widths (clamped cleanly to <= 100% total).
 */
export function computeBudgetHealthSegments(params: {
  budgetCents: number | null;
  purchaseCents: number;
  subPaidCents: number;
  subPendingAndEstimatedCents: number;
  basis: BudgetBasis;
}): BudgetHealthSegments {
  const {
    budgetCents,
    purchaseCents,
    subPaidCents,
    subPendingAndEstimatedCents,
    basis,
  } = params;

  const activeEstCents = basis === "estimated" ? subPendingAndEstimatedCents : 0;
  const activeUsedCents = purchaseCents + subPaidCents + activeEstCents;
  const denominator =
    budgetCents !== null && budgetCents > 0 ? budgetCents : activeUsedCents;

  if (denominator <= 0) {
    return {
      purchaseWidthPct: 0,
      subPaidWidthPct: 0,
      subEstimatedWidthPct: 0,
      purchaseSharePct: 0,
      subPaidSharePct: 0,
      subEstimatedSharePct: 0,
      overspent: false,
    };
  }

  const purchaseSharePct = roundOneDecimal((purchaseCents / denominator) * 100);
  const subPaidSharePct = roundOneDecimal((subPaidCents / denominator) * 100);
  const subEstimatedSharePct = roundOneDecimal(
    (subPendingAndEstimatedCents / denominator) * 100,
  );

  const overspent = budgetCents !== null && budgetCents > 0 && activeUsedCents > budgetCents;
  const barDenominator = overspent ? activeUsedCents : denominator;

  return {
    purchaseWidthPct:
      barDenominator > 0 ? Math.max(0, Math.min(100, (purchaseCents / barDenominator) * 100)) : 0,
    subPaidWidthPct:
      barDenominator > 0 ? Math.max(0, Math.min(100, (subPaidCents / barDenominator) * 100)) : 0,
    subEstimatedWidthPct:
      barDenominator > 0 ? Math.max(0, Math.min(100, (activeEstCents / barDenominator) * 100)) : 0,
    purchaseSharePct,
    subPaidSharePct,
    subEstimatedSharePct,
    overspent,
  };
}

/**
 * Finds the peak trend bucket (strictly > 0). Returns null if all buckets are 0.
 */
export function findPeakTrendBucket(
  trend: ReadonlyArray<TrendBucketPoint>,
): { index: number; point: TrendBucketPoint } | null {
  let peakIndex = -1;
  let peakValue = 0;
  for (let i = 0; i < trend.length; i += 1) {
    if (trend[i].totalCents > peakValue) {
      peakValue = trend[i].totalCents;
      peakIndex = i;
    }
  }
  if (peakIndex < 0) {
    return null;
  }
  return { index: peakIndex, point: trend[peakIndex] };
}

/**
 * Expense-oriented comparison tone: higher spending is danger, lower spending is positive.
 */
export function getExpenseComparisonTone(
  metric: ComparisonMetric,
): "danger" | "positive" | "neutral" {
  if (metric.changePercent === null || metric.changePercent === 0) {
    return "neutral";
  }
  return metric.changePercent > 0 ? "danger" : "positive";
}

export function getBudgetAlertTone(level: BudgetAlertLevel): "danger" | "warning" | "positive" {
  if (level === "exceeded") return "danger";
  if (level === "warning") return "warning";
  return "positive";
}

export function formatDueSoonItemSummary(sub: SubscriptionItem): string {
  if (sub.reminderKind === "trial") {
    return `${sub.name}（试用即将结束 · ${sub.trialEndDate}）`;
  }
  if (sub.reminderKind === "expiry") {
    return `${sub.name}（到期不续 · ${sub.nextBillingDate}）`;
  }
  const dayLabel =
    sub.daysUntilNextBilling === 0 ? "今日扣费" : `${sub.daysUntilNextBilling}天后`;
  return `${sub.name}（${dayLabel} · ${formatCentsToYuan(sub.amountCents)}）`;
}

export function buildCategoryPurchasesHref(
  categoryId: number,
  range: Pick<ResolvedDateRange, "singleMonth" | "from" | "to">,
): string {
  const params = new URLSearchParams();
  params.set("categoryId", String(categoryId));
  if (range.singleMonth) {
    params.set("month", range.singleMonth);
  } else {
    params.set("startDate", range.from);
    params.set("endDate", range.to);
  }
  return `/purchases?${params.toString()}`;
}

export function buildProviderPurchasesHref(
  provider: string,
  range: Pick<ResolvedDateRange, "singleMonth" | "from" | "to">,
): string {
  const params = new URLSearchParams();
  params.set("provider", provider);
  if (range.singleMonth) {
    params.set("month", range.singleMonth);
  } else {
    params.set("startDate", range.from);
    params.set("endDate", range.to);
  }
  return `/purchases?${params.toString()}`;
}

export function getActiveBudgetMetric(
  budget: BudgetDualStatus,
  basis: BudgetBasis,
) {
  return basis === "paid" ? budget.paid : budget.withEstimated;
}
