import { describe, expect, it } from "vitest";
import {
  budgetKeyFor,
  calculateBudgetMetric,
  calculateDualBudgetStatus,
  getBudgetAlertLevel,
  getRemainingDaysInPeriod,
  getYearMonthsInRange,
  resolveBudgetForMonth,
  resolveBudgetsForDateRange,
  type BudgetRule,
} from "./budgets";

describe("budget key and resolution", () => {
  const rules: BudgetRule[] = [
    { id: 1, categoryId: null, month: null, amountCents: 500000 }, // ¥5,000 total default
    { id: 2, categoryId: null, month: "2026-12", amountCents: 800000 }, // ¥8,000 Dec override
    { id: 3, categoryId: 1, month: null, amountCents: 150000 }, // ¥1,500 cat 1 default
    { id: 4, categoryId: 1, month: "2026-11", amountCents: 200000 }, // ¥2,000 cat 1 Nov override
    { id: 5, categoryId: 2, month: "2026-12", amountCents: 120000 }, // ¥1,200 cat 2 Dec only
  ];

  it("builds deterministic budget keys", () => {
    expect(budgetKeyFor(null, null)).toBe("total:default");
    expect(budgetKeyFor(null, "2026-12")).toBe("total:2026-12");
    expect(budgetKeyFor(3, null)).toBe("category:3:default");
    expect(budgetKeyFor(3, "2026-01")).toBe("category:3:2026-01");
    expect(() => budgetKeyFor(null, "2026-13")).toThrow();
  });

  it("prefers month override over recurring default and isolates scopes", () => {
    expect(resolveBudgetForMonth(rules, null, "2026-12")).toEqual({
      amountCents: 800000,
      source: "override",
      ruleId: 2,
    });
    expect(resolveBudgetForMonth(rules, null, "2026-11")).toEqual({
      amountCents: 500000,
      source: "default",
      ruleId: 1,
    });
    expect(resolveBudgetForMonth(rules, 1, "2026-11")).toEqual({
      amountCents: 200000,
      source: "override",
      ruleId: 4,
    });
    expect(resolveBudgetForMonth(rules, 1, "2027-01")).toEqual({
      amountCents: 150000,
      source: "default",
      ruleId: 3,
    });
    expect(resolveBudgetForMonth(rules, 2, "2026-12")).toEqual({
      amountCents: 120000,
      source: "override",
      ruleId: 5,
    });
    expect(resolveBudgetForMonth(rules, 2, "2026-11")).toBeNull();
    expect(resolveBudgetForMonth(rules, 99, "2026-12")).toBeNull();
  });

  it("resolves budgets across cross-year date ranges with mixed overrides and defaults", () => {
    expect(getYearMonthsInRange("2026-11-15", "2027-02-01")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);

    // Total budget across 2026-11..2027-02: 500000 + 800000 + 500000 + 500000
    expect(resolveBudgetsForDateRange(rules, null, "2026-11-01", "2027-02-28")).toEqual({
      amountCents: 2300000,
      monthsCount: 4,
      coveredMonthsCount: 4,
      source: "mixed",
    });

    // Category 2 only has override in 2026-12 across the 12-month year
    expect(resolveBudgetsForDateRange(rules, 2, "2026-01-01", "2026-12-31")).toEqual({
      amountCents: 120000,
      monthsCount: 12,
      coveredMonthsCount: 1,
      source: "override",
    });

    expect(resolveBudgetsForDateRange(rules, 99, "2026-01-01", "2026-12-31")).toBeNull();
  });
});

describe("remaining days, alert levels, and daily available calculation", () => {
  it("computes remaining days accurately across start, mid, end of month, leap Feb, past, and future", () => {
    expect(getRemainingDaysInPeriod("2026-12-01", "2026-12-31", "2026-12-01")).toBe(31);
    expect(getRemainingDaysInPeriod("2026-12-01", "2026-12-31", "2026-12-22")).toBe(10);
    expect(getRemainingDaysInPeriod("2026-12-01", "2026-12-31", "2026-12-31")).toBe(1);
    expect(getRemainingDaysInPeriod("2026-11-01", "2026-11-30", "2026-12-01")).toBe(0);
    expect(getRemainingDaysInPeriod("2027-01-01", "2027-01-31", "2026-12-22")).toBe(31);
    expect(getRemainingDaysInPeriod("2024-02-01", "2024-02-29", "2024-02-28")).toBe(2);
  });

  it("applies strict >80% warning and >100% exceeded thresholds without floating-point drift", () => {
    expect(getBudgetAlertLevel(0, 10000)).toBe("normal");
    expect(getBudgetAlertLevel(8000, 10000)).toBe("normal"); // exactly 80%
    expect(getBudgetAlertLevel(8001, 10000)).toBe("warning"); // > 80%
    expect(getBudgetAlertLevel(10000, 10000)).toBe("warning"); // exactly 100%
    expect(getBudgetAlertLevel(10001, 10000)).toBe("exceeded"); // > 100%

    // Non-decimal divisor (30000 * 0.8 = 24000)
    expect(getBudgetAlertLevel(24000, 30000)).toBe("normal");
    expect(getBudgetAlertLevel(24001, 30000)).toBe("warning");
  });

  it("computes daily available allowance for active, overspent, and ended periods", () => {
    // 10000 remaining over 3 days -> floor(10000 / 3) = 3333 cents/day
    expect(calculateBudgetMetric(30000, 20000, 3)).toEqual({
      budgetCents: 30000,
      usedCents: 20000,
      remainingCents: 10000,
      usagePercent: 66.7,
      dailyAvailableCents: 3333,
      alertLevel: "normal",
    });

    // Overspent: remaining is negative, dailyAvailable is 0
    expect(calculateBudgetMetric(30000, 35000, 5)).toEqual({
      budgetCents: 30000,
      usedCents: 35000,
      remainingCents: -5000,
      usagePercent: 116.7,
      dailyAvailableCents: 0,
      alertLevel: "exceeded",
    });

    // Ended period: remainingDays = 0 -> dailyAvailableCents = null
    expect(calculateBudgetMetric(30000, 25000, 0)).toEqual({
      budgetCents: 30000,
      usedCents: 25000,
      remainingCents: 5000,
      usagePercent: 83.3,
      dailyAvailableCents: null,
      alertLevel: "warning",
    });
  });

  it("splits paid vs withEstimated budget consumption accurately", () => {
    const status = calculateDualBudgetStatus({
      budgetCents: 300000, // ¥3,000
      source: "override",
      purchaseCents: 180000, // ¥1,800
      subscriptionPaidCents: 20000, // ¥200
      subscriptionPendingCents: 50000, // ¥500
      subscriptionEstimatedCents: 60000, // ¥600
      remainingDays: 10,
    });

    // Paid = 180000 + 20000 = 200000 (66.7%, normal, remaining 100000, daily 10000)
    expect(status.paid).toEqual({
      budgetCents: 300000,
      usedCents: 200000,
      remainingCents: 100000,
      usagePercent: 66.7,
      dailyAvailableCents: 10000,
      alertLevel: "normal",
    });

    // WithEstimated = 200000 + 50000 + 60000 = 310000 (103.3%, exceeded, remaining -10000, daily 0)
    expect(status.withEstimated).toEqual({
      budgetCents: 300000,
      usedCents: 310000,
      remainingCents: -10000,
      usagePercent: 103.3,
      dailyAvailableCents: 0,
      alertLevel: "exceeded",
    });
  });
});
