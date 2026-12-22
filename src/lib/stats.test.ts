import { describe, expect, it } from "vitest";
import {
  calculateAnnualSummary,
  calculateComparison,
  calculateDateRangeSummary,
  getComparisonRanges,
  isIncompleteMonthRange,
  resolveDashboardDateRange,
} from "./stats";

describe("date range resolution and incomplete month detection", () => {
  it("resolves all preset ranges including cross-year January edge cases", () => {
    // Mid-year & year-end presets on 2026-12-22
    expect(resolveDashboardDateRange({ preset: "this_month", referenceDate: "2026-12-22" })).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
      granularity: "day",
      singleMonth: "2026-12",
      isIncompleteMonth: true,
    });

    expect(resolveDashboardDateRange({ preset: "last_month", referenceDate: "2026-12-22" })).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
      granularity: "day",
      singleMonth: "2026-11",
      isIncompleteMonth: false,
    });

    expect(resolveDashboardDateRange({ preset: "this_year", referenceDate: "2026-12-22" })).toMatchObject({
      from: "2026-01-01",
      to: "2026-12-31",
      granularity: "month",
      singleMonth: null,
      isIncompleteMonth: true,
    });

    expect(resolveDashboardDateRange({ preset: "last_year", referenceDate: "2026-12-22" })).toMatchObject({
      from: "2025-01-01",
      to: "2025-12-31",
      granularity: "month",
      singleMonth: null,
      isIncompleteMonth: false,
    });

    // Cross-year in January: last_month -> Dec prior year, last_12_months -> Feb prior year .. Jan
    expect(resolveDashboardDateRange({ preset: "last_month", referenceDate: "2026-01-10" })).toMatchObject({
      from: "2025-12-01",
      to: "2025-12-31",
      isIncompleteMonth: false,
    });
    expect(
      resolveDashboardDateRange({ preset: "last_12_months", referenceDate: "2026-01-10" }),
    ).toMatchObject({
      from: "2025-02-01",
      to: "2026-01-31",
      granularity: "month",
      isIncompleteMonth: true,
    });
  });

  it("detects incomplete months on boundary days accurately", () => {
    expect(isIncompleteMonthRange("2026-12-01", "2026-12-31", "2026-12-22")).toBe(true);
    expect(isIncompleteMonthRange("2026-12-01", "2026-12-31", "2026-12-31")).toBe(true);
    expect(isIncompleteMonthRange("2026-12-01", "2026-12-31", "2027-01-01")).toBe(false);
    expect(isIncompleteMonthRange("2026-12-01", "2026-12-15", "2026-12-22")).toBe(false);
    expect(isIncompleteMonthRange("2026-12-01", "2026-12-22", "2026-12-22")).toBe(true);
  });

  it("computes MoM and YoY ranges for calendar-aligned, cross-year, leap-year, and arbitrary ranges", () => {
    // Cross-year single month (Jan 2026)
    expect(getComparisonRanges("2026-01-01", "2026-01-31")).toEqual({
      mom: { from: "2025-12-01", to: "2025-12-31" },
      yoy: { from: "2025-01-01", to: "2025-01-31" },
    });

    // Non-leap Feb comparing YoY against leap Feb includes Feb 29
    expect(getComparisonRanges("2025-02-01", "2025-02-28")).toEqual({
      mom: { from: "2025-01-01", to: "2025-01-31" },
      yoy: { from: "2024-02-01", to: "2024-02-29" },
    });

    // Leap Feb comparing YoY against non-leap Feb clamps to Feb 28
    expect(getComparisonRanges("2024-02-01", "2024-02-29")).toEqual({
      mom: { from: "2024-01-01", to: "2024-01-31" },
      yoy: { from: "2023-02-01", to: "2023-02-28" },
    });

    // Arbitrary custom 10-day range across year boundary
    expect(getComparisonRanges("2025-12-25", "2026-01-03")).toEqual({
      mom: { from: "2025-12-15", to: "2025-12-24" },
      yoy: { from: "2024-12-25", to: "2025-01-03" },
    });

    // Single leap day custom range
    expect(getComparisonRanges("2024-02-29", "2024-02-29")).toEqual({
      mom: { from: "2024-02-28", to: "2024-02-28" },
      yoy: { from: "2023-02-28", to: "2023-02-28" },
    });
  });
});

describe("YoY and MoM comparison edge cases", () => {
  it("returns em-dash instead of Infinity or NaN when baseline is 0", () => {
    expect(calculateComparison(50000, 0)).toEqual({
      currentCents: 50000,
      baselineCents: 0,
      deltaCents: 50000,
      changePercent: null,
      displayPercent: "—",
    });

    expect(calculateComparison(0, 0)).toEqual({
      currentCents: 0,
      baselineCents: 0,
      deltaCents: 0,
      changePercent: null,
      displayPercent: "—",
    });
  });

  it("calculates positive, zero, and -100% changes cleanly", () => {
    expect(calculateComparison(15000, 10000)).toEqual({
      currentCents: 15000,
      baselineCents: 10000,
      deltaCents: 5000,
      changePercent: 50,
      displayPercent: "+50%",
    });

    expect(calculateComparison(0, 10000)).toEqual({
      currentCents: 0,
      baselineCents: 10000,
      deltaCents: -10000,
      changePercent: -100,
      displayPercent: "-100%",
    });

    expect(calculateComparison(10000, 10000)).toEqual({
      currentCents: 10000,
      baselineCents: 10000,
      deltaCents: 0,
      changePercent: 0,
      displayPercent: "0%",
    });
  });
});

describe("date-range aggregation with budgets, comparisons, and annual summary", () => {
  const categories = [
    { id: 1, name: "餐饮", color: "#f97316" },
    { id: 2, name: "数码", color: "#6366f1" },
    { id: 3, name: "娱乐", color: "#8b5cf6" },
  ];

  const subscriptions = [
    {
      id: 1,
      provider: "OpenAI",
      amountCents: 14500,
      billingCycle: "monthly" as const,
      startDate: "2025-11-25",
      nextBillingDate: "2026-12-25",
      status: "active" as const,
      categoryId: 2,
    },
    {
      id: 2,
      provider: "Spotify",
      amountCents: 1800,
      billingCycle: "monthly" as const,
      startDate: "2025-12-10",
      nextBillingDate: "2027-01-10",
      status: "active" as const,
      categoryId: 3,
    },
  ];

  const charges = [
    // Current month (2026-12): sub 2 paid on 12-10, sub 1 will be estimated on 12-25 (> today 12-22)
    { subscriptionId: 2, dueDate: "2026-12-10", status: "paid" as const, amountCents: 1800 },
    // Previous month (2026-11): sub 1 pending, sub 2 skipped
    { subscriptionId: 1, dueDate: "2026-11-25", status: "paid" as const, amountCents: 14500 },
    { subscriptionId: 2, dueDate: "2026-11-10", status: "skipped" as const, amountCents: 1800 },
    // Last year (2025-12): sub 2 paid
    { subscriptionId: 2, dueDate: "2025-12-10", status: "paid" as const, amountCents: 1800 },
  ];

  const purchases = [
    { id: 1, provider: "美团", amountCents: 85000, categoryId: 1, purchaseDate: "2026-12-05" },
    { id: 2, provider: "京东", amountCents: 20000, categoryId: 2, purchaseDate: "2026-12-12" },
    { id: 3, provider: "美团", amountCents: 50000, categoryId: 1, purchaseDate: "2026-11-18" },
    { id: 4, provider: "淘宝", amountCents: 40000, categoryId: 1, purchaseDate: "2025-12-08" },
    // Outside Dec 2026
    { id: 5, provider: "京东", amountCents: 300000, categoryId: 2, purchaseDate: "2026-06-18" },
  ];

  const budgets = [
    { categoryId: null, month: null, amountCents: 120000 }, // ¥1,200 default total
    { categoryId: 1, month: "2026-12", amountCents: 100000 }, // ¥1,000 Dec override for 餐饮
    { categoryId: 3, month: null, amountCents: 5000 }, // ¥50 default for 娱乐
  ];

  it("aggregates current month with dual-metric budgets, category comparisons, and daily trend", () => {
    const summary = calculateDateRangeSummary({
      preset: "this_month",
      purchases,
      charges,
      subscriptions,
      categories,
      budgets,
      referenceDate: "2026-12-22",
    });

    expect(summary.isIncompleteMonth).toBe(true);
    expect(summary.trendGranularity).toBe("day");
    expect(summary.trend).toHaveLength(31);

    // Purchases in 2026-12: 85000 + 20000 = 105000
    // Charges in 2026-12: 1800 paid + 14500 estimated = 16300
    // Total = 121300
    expect(summary.purchaseTotalCents).toBe(105000);
    expect(summary.subscriptionTotals).toEqual({ paid: 1800, pending: 0, estimated: 14500 });
    expect(summary.totalCents).toBe(121300);

    // MoM (2026-11): 50000 purchase + 14500 paid sub = 64500 -> delta +56800 (+88.1%)
    expect(summary.comparisons.total.mom).toMatchObject({
      baselineCents: 64500,
      deltaCents: 56800,
      changePercent: 88.1,
      displayPercent: "+88.1%",
    });
    // YoY (2025-12): 40000 purchase + 1800 paid sub = 41800 -> delta +79500 (+190.2%)
    expect(summary.comparisons.total.yoy).toMatchObject({
      baselineCents: 41800,
      deltaCents: 79500,
      changePercent: 190.2,
      displayPercent: "+190.2%",
    });

    // Budget = 120000; remainingDays on Dec 22 = 10
    // Paid = 105000 + 1800 = 106800 (89% -> warning yellow, remaining 13200, daily 1320)
    // WithEstimated = 121300 (101.1% -> exceeded red, remaining -1300, daily 0)
    expect(summary.budget).not.toBeNull();
    expect(summary.budget!.paid).toEqual({
      budgetCents: 120000,
      usedCents: 106800,
      remainingCents: 13200,
      usagePercent: 89,
      dailyAvailableCents: 1320,
      alertLevel: "warning",
    });
    expect(summary.budget!.withEstimated).toEqual({
      budgetCents: 120000,
      usedCents: 121300,
      remainingCents: -1300,
      usagePercent: 101.1,
      dailyAvailableCents: 0,
      alertLevel: "exceeded",
    });

    // Category breakdown includes 餐饮 (85000/100000 -> 85% warning, YoY +112.5%),
    // 数码 (20000+14500 = 34500, YoY baseline 0 -> "—"), 娱乐 (1800/5000 -> 36% normal)
    const food = summary.categoryBreakdown.find((c) => c.categoryId === 1)!;
    expect(food.budget?.paid.alertLevel).toBe("warning");
    expect(food.comparison.mom.displayPercent).toBe("+70%");
    expect(food.comparison.yoy.displayPercent).toBe("+112.5%");

    const digital = summary.categoryBreakdown.find((c) => c.categoryId === 2)!;
    expect(digital.comparison.yoy.displayPercent).toBe("—");
    expect(digital.comparison.yoy.changePercent).toBeNull();
    expect(digital.budget).toBeNull();
  });

  it("includes budgeted categories with 0 spend in category breakdown and handles arbitrary ranges", () => {
    const summary = calculateDateRangeSummary({
      preset: "custom",
      from: "2026-12-01",
      to: "2026-12-04",
      purchases,
      charges,
      subscriptions,
      categories,
      budgets,
      referenceDate: "2026-12-22",
    });

    expect(summary.isIncompleteMonth).toBe(false);
    expect(summary.totalCents).toBe(0);
    // Budgeted categories (餐饮, 娱乐) still appear with 0 spend & 0% progress
    expect(summary.categoryBreakdown.map((c) => c.categoryId)).toEqual([1, 3]);
    expect(summary.categoryBreakdown[0].budget?.paid.usedCents).toBe(0);
  });

  it("returns daily monthlyTrend within one month and monthly aggregation across months", () => {
    // Sub-month range inside 2026-12: returns daily points with non-zero totals
    const withinMonth = calculateDateRangeSummary({
      preset: "custom",
      from: "2026-12-01",
      to: "2026-12-15",
      purchases,
      charges,
      subscriptions,
      categories,
      referenceDate: "2026-12-22",
    });
    expect(withinMonth.trendGranularity).toBe("day");
    expect(withinMonth.trend).toHaveLength(15);
    expect(withinMonth.monthlyTrend).toHaveLength(15);
    expect(withinMonth.monthlyTrend.find((p) => p.month === "2026-12-05")).toMatchObject({
      label: "12/05",
      purchaseCents: 85000,
      subscriptionCents: 0,
      totalCents: 85000,
    });
    expect(withinMonth.monthlyTrend.find((p) => p.month === "2026-12-10")).toMatchObject({
      label: "12/10",
      purchaseCents: 0,
      subscriptionCents: 1800,
      totalCents: 1800,
    });
    expect(withinMonth.monthlyTrend.reduce((s, p) => s + p.totalCents, 0)).toBe(
      withinMonth.totalCents,
    );

    // Cross-month short range (2026-11-15 .. 2026-12-15): aggregates by month
    const crossMonth = calculateDateRangeSummary({
      preset: "custom",
      from: "2026-11-15",
      to: "2026-12-15",
      purchases,
      charges,
      subscriptions,
      categories,
      referenceDate: "2026-12-22",
    });
    expect(crossMonth.trendGranularity).toBe("month");
    expect(crossMonth.trend).toHaveLength(2);
    expect(crossMonth.monthlyTrend).toEqual([
      {
        month: "2026-11",
        label: "26/11",
        purchaseCents: 50000,
        subscriptionCents: 14500,
        totalCents: 64500,
      },
      {
        month: "2026-12",
        label: "26/12",
        purchaseCents: 105000,
        subscriptionCents: 1800,
        totalCents: 106800,
      },
    ]);
  });

  it("computes annual summary with paid subscription total, rankings, monthly bars, and top 10 purchases", () => {
    const manyPurchases = Array.from({ length: 12 }, (_, idx) => ({
      id: idx + 1,
      name: `商品 ${idx + 1}`,
      provider: idx % 2 === 0 ? "京东" : "淘宝",
      channel: "线上",
      amountCents: (idx + 1) * 10000,
      categoryId: (idx % 3) + 1,
      purchaseDate: `2026-${String((idx % 12) + 1).padStart(2, "0")}-15`,
    }));

    const annual = calculateAnnualSummary({
      year: 2026,
      purchases: [
        ...manyPurchases,
        { id: 99, name: "去年大件", provider: "Apple", amountCents: 500000, categoryId: 2, purchaseDate: "2025-11-11" },
      ],
      charges: [
        { subscriptionId: 1, dueDate: "2026-05-25", status: "paid", amountCents: 14500 },
        { subscriptionId: 1, dueDate: "2026-11-25", status: "pending", amountCents: 14500 },
        { subscriptionId: 2, dueDate: "2026-12-10", status: "skipped", amountCents: 1800 },
      ],
      subscriptions,
      categories,
      referenceDate: "2026-12-22",
    });

    expect(annual.year).toBe(2026);
    expect(annual.isIncompleteYear).toBe(true);
    expect(annual.purchaseCount).toBe(12);
    // Sum 1..12 * 10000 = 780000
    expect(annual.purchaseTotalCents).toBe(780000);
    // Paid subscription = 14500; Pending = 14500; Estimated on 2026-12-25 = 14500 (sub 1)
    expect(annual.subscriptionPaidTotalCents).toBe(14500);
    expect(annual.subscriptionTotals).toEqual({ paid: 14500, pending: 14500, estimated: 14500 });
    expect(annual.totalCents).toBe(780000 + 43500);
    expect(annual.monthlyTrend).toHaveLength(12);
    expect(annual.topPurchases).toHaveLength(10);
    expect(annual.topPurchases[0]).toMatchObject({ id: 12, name: "商品 12", amountCents: 120000 });
    expect(annual.topPurchases[9]).toMatchObject({ id: 3, name: "商品 3", amountCents: 30000 });
    expect(annual.categoryRanking[0].rank).toBe(1);
    expect(annual.providerRanking[0].rank).toBe(1);
  });

  it("restores 31st billing day in March after February clamping when billingAnchor is null", () => {
    const monthEndSub = {
      id: 10,
      provider: "Cloud",
      amountCents: 10000,
      billingCycle: "monthly" as const,
      billingAnchor: null,
      autoRenew: true,
      startDate: "2025-12-15",
      nextBillingDate: "2026-01-31",
      status: "active" as const,
      categoryId: 2,
    };

    const summary = calculateDateRangeSummary({
      preset: "custom",
      from: "2026-03-01",
      to: "2026-03-31",
      purchases: [],
      charges: [],
      subscriptions: [monthEndSub],
      categories,
      referenceDate: "2026-02-15",
    });

    expect(summary.subscriptionTotals).toEqual({ paid: 0, pending: 0, estimated: 10000 });
    expect(summary.trend.find((d) => d.key === "2026-03-31")?.subscriptionCents).toBe(10000);
    expect(summary.trend.find((d) => d.key === "2026-03-28")?.subscriptionCents).toBe(0);
  });
});
