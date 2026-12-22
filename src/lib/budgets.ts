import {
  diffCalendarDays,
  isValidDateString,
  isValidYearMonth,
  shiftYearMonth,
} from "./finance";

export type BudgetAlertLevel = "normal" | "warning" | "exceeded";
export type BudgetSource = "override" | "default";
export type RangeBudgetSource = BudgetSource | "mixed";

export interface BudgetRule {
  id?: number;
  categoryId: number | null;
  month: string | null;
  amountCents: number;
}

export interface ResolvedBudget {
  amountCents: number;
  source: BudgetSource;
  ruleId?: number;
}

export interface RangeResolvedBudget {
  amountCents: number;
  monthsCount: number;
  coveredMonthsCount: number;
  source: RangeBudgetSource;
}

export interface BudgetMetric {
  budgetCents: number;
  usedCents: number;
  remainingCents: number;
  usagePercent: number;
  dailyAvailableCents: number | null;
  alertLevel: BudgetAlertLevel;
}

export interface BudgetDualStatus {
  budgetCents: number;
  source: RangeBudgetSource;
  remainingDays: number;
  paid: BudgetMetric;
  withEstimated: BudgetMetric;
}

export function budgetKeyFor(categoryId: number | null, month: string | null): string {
  if (month !== null && !isValidYearMonth(month)) {
    throw new Error(`Invalid budget month: ${month}`);
  }
  const scope = categoryId === null ? "total" : `category:${categoryId}`;
  return `${scope}:${month ?? "default"}`;
}

export function getYearMonthsInRange(from: string, to: string): string[] {
  if (!isValidDateString(from) || !isValidDateString(to) || from > to) {
    throw new Error(`Invalid date range: ${from}..${to}`);
  }
  const startMonth = from.slice(0, 7);
  const endMonth = to.slice(0, 7);
  const months: string[] = [];
  let cursor = startMonth;
  while (cursor <= endMonth) {
    months.push(cursor);
    cursor = shiftYearMonth(cursor, 1);
  }
  return months;
}

/**
 * Resolves the effective monthly budget for a target scope (null = overall monthly budget,
 * positive categoryId = category monthly budget) and YYYY-MM month.
 * A month-specific override always takes precedence over the recurring monthly default.
 */
export function resolveBudgetForMonth(
  rules: ReadonlyArray<BudgetRule>,
  categoryId: number | null,
  month: string,
): ResolvedBudget | null {
  if (!isValidYearMonth(month)) {
    throw new Error(`Invalid month: ${month}`);
  }
  let defaultRule: BudgetRule | undefined;
  for (const rule of rules) {
    if (rule.categoryId !== categoryId) continue;
    if (rule.month === month) {
      return {
        amountCents: rule.amountCents,
        source: "override",
        ruleId: rule.id,
      };
    }
    if (rule.month === null) {
      defaultRule = rule;
    }
  }
  if (!defaultRule) return null;
  return {
    amountCents: defaultRule.amountCents,
    source: "default",
    ruleId: defaultRule.id,
  };
}

/**
 * Resolves and sums the effective monthly budgets across all months spanned by [from, to].
 * Returns null if none of the spanned months have a budget rule configured.
 */
export function resolveBudgetsForDateRange(
  rules: ReadonlyArray<BudgetRule>,
  categoryId: number | null,
  from: string,
  to: string,
): RangeResolvedBudget | null {
  const months = getYearMonthsInRange(from, to);
  let totalAmountCents = 0;
  let coveredMonthsCount = 0;
  let hasOverride = false;
  let hasDefault = false;

  for (const month of months) {
    const resolved = resolveBudgetForMonth(rules, categoryId, month);
    if (!resolved) continue;
    totalAmountCents += resolved.amountCents;
    coveredMonthsCount += 1;
    if (resolved.source === "override") hasOverride = true;
    else hasDefault = true;
  }

  if (coveredMonthsCount === 0) return null;
  const source: RangeBudgetSource =
    hasOverride && hasDefault ? "mixed" : hasOverride ? "override" : "default";

  return {
    amountCents: totalAmountCents,
    monthsCount: months.length,
    coveredMonthsCount,
    source,
  };
}

/**
 * Computes inclusive remaining calendar days in [from, to] relative to referenceDate.
 * Returns 0 once referenceDate is past the end of the period.
 */
export function getRemainingDaysInPeriod(
  from: string,
  to: string,
  referenceDate: string,
): number {
  if (!isValidDateString(from) || !isValidDateString(to) || !isValidDateString(referenceDate)) {
    throw new Error("Invalid date input");
  }
  if (from > to) {
    throw new Error(`Invalid date range: ${from}..${to}`);
  }
  if (referenceDate > to) return 0;
  if (referenceDate < from) return diffCalendarDays(from, to) + 1;
  return diffCalendarDays(referenceDate, to) + 1;
}

/**
 * Classifies budget consumption using exact integer arithmetic:
 * - > 100% -> "exceeded" (red)
 * - > 80%  -> "warning"  (yellow)
 * - <= 80% -> "normal"
 */
export function getBudgetAlertLevel(usedCents: number, budgetCents: number): BudgetAlertLevel {
  if (budgetCents <= 0) {
    return usedCents > 0 ? "exceeded" : "normal";
  }
  if (usedCents > budgetCents) return "exceeded";
  if (usedCents * 5 > budgetCents * 4) return "warning";
  return "normal";
}

export function calculateBudgetMetric(
  budgetCents: number,
  usedCents: number,
  remainingDays: number,
): BudgetMetric {
  const remainingCents = budgetCents - usedCents;
  const rawPct = budgetCents > 0 ? Math.round((usedCents / budgetCents) * 1000) / 10 : 0;
  const usagePercent = Object.is(rawPct, -0) ? 0 : rawPct;
  const dailyAvailableCents =
    remainingDays <= 0
      ? null
      : remainingCents <= 0
        ? 0
        : Math.floor(remainingCents / remainingDays);

  return {
    budgetCents,
    usedCents,
    remainingCents,
    usagePercent,
    dailyAvailableCents,
    alertLevel: getBudgetAlertLevel(usedCents, budgetCents),
  };
}

export function calculateDualBudgetStatus(params: {
  budgetCents: number;
  source: RangeBudgetSource;
  purchaseCents: number;
  subscriptionPaidCents: number;
  subscriptionPendingCents: number;
  subscriptionEstimatedCents: number;
  remainingDays: number;
}): BudgetDualStatus {
  const paidUsedCents = params.purchaseCents + params.subscriptionPaidCents;
  const withEstimatedUsedCents =
    paidUsedCents + params.subscriptionPendingCents + params.subscriptionEstimatedCents;

  return {
    budgetCents: params.budgetCents,
    source: params.source,
    remainingDays: params.remainingDays,
    paid: calculateBudgetMetric(params.budgetCents, paidUsedCents, params.remainingDays),
    withEstimated: calculateBudgetMetric(
      params.budgetCents,
      withEstimatedUsedCents,
      params.remainingDays,
    ),
  };
}
