import { describe, expect, it } from "vitest";
import {
  addMonthsAnchored,
  addYearsAnchored,
  calculateActiveMonthlyTotalCents,
  calculateMonthlyDashboardSummary,
  calculateMonthlyEquivalentCents,
  calculateNextBillingDate,
  diffCalendarDays,
  formatCentsForInput,
  formatCentsToYuan,
  getRecentYearMonths,
  getSubscriptionEmptyState,
  isDashboardEmpty,
  isSubscriptionDueInMonth,
  isSubscriptionDueSoon,
  isValidDateString,
  parseYuanToCents,
  resolveEffectiveNextBillingDate,
} from "./finance";

describe("money parsing and formatting (integer cents)", () => {
  it("parses yuan inputs to integer cents without floating point drift", () => {
    expect(parseYuanToCents("19.90")).toBe(1990);
    expect(parseYuanToCents("19.9")).toBe(1990);
    expect(parseYuanToCents("0.01")).toBe(1);
    expect(parseYuanToCents("1,234.56")).toBe(123456);
    expect(parseYuanToCents("100")).toBe(10000);
    expect(parseYuanToCents(19.99)).toBe(1999);
  });

  it("rejects invalid or overly precise money inputs", () => {
    expect(parseYuanToCents("")).toBeNull();
    expect(parseYuanToCents("-10")).toBeNull();
    expect(parseYuanToCents("12.345")).toBeNull();
    expect(parseYuanToCents("abc")).toBeNull();
  });

  it("formats cents back to yuan strings cleanly", () => {
    expect(formatCentsToYuan(1990)).toBe("¥19.90");
    expect(formatCentsToYuan(123456, { withSymbol: false })).toBe("1,234.56");
    expect(formatCentsToYuan(-500)).toBe("-¥5.00");
    expect(formatCentsForInput(1990)).toBe("19.90");
    expect(formatCentsForInput(5)).toBe("0.05");
  });
});

describe("date helpers and next billing date calculation", () => {
  it("validates calendar dates strictly", () => {
    expect(isValidDateString("2026-12-22")).toBe(true);
    expect(isValidDateString("2024-02-29")).toBe(true);
    expect(isValidDateString("2026-02-29")).toBe(false);
    expect(isValidDateString("2026-13-01")).toBe(false);
    expect(isValidDateString("2026-04-31")).toBe(false);
  });

  it("clamps end-of-month dates while preserving the original anchor day", () => {
    expect(addMonthsAnchored("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsAnchored("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonthsAnchored("2026-01-31", 3)).toBe("2026-04-30");
    expect(addYearsAnchored("2024-02-29", 1)).toBe("2025-02-28");
    expect(addYearsAnchored("2024-02-29", 4)).toBe("2028-02-29");
  });

  it("calculates next billing date for monthly subscriptions", () => {
    expect(calculateNextBillingDate("2026-01-15", "monthly", "2026-12-22")).toBe("2027-01-15");
    expect(calculateNextBillingDate("2026-01-25", "monthly", "2026-12-22")).toBe("2026-12-25");
    // Exact billing day today returns today
    expect(calculateNextBillingDate("2026-05-22", "monthly", "2026-12-22")).toBe("2026-12-22");
    // Future start date stays startDate
    expect(calculateNextBillingDate("2027-01-05", "monthly", "2026-12-22")).toBe("2027-01-05");
    // Month-end anchoring across February
    expect(calculateNextBillingDate("2026-01-31", "monthly", "2026-03-01")).toBe("2026-03-31");
  });

  it("calculates next billing date for yearly subscriptions", () => {
    expect(calculateNextBillingDate("2024-06-10", "yearly", "2026-12-22")).toBe("2027-06-10");
    expect(calculateNextBillingDate("2024-12-28", "yearly", "2026-12-22")).toBe("2026-12-28");
    expect(calculateNextBillingDate("2025-12-22", "yearly", "2026-12-22")).toBe("2026-12-22");
    expect(calculateNextBillingDate("2024-02-29", "yearly", "2026-03-01")).toBe("2027-02-28");
  });

  it("resolves overdue stored nextBillingDate while keeping manual future overrides", () => {
    expect(
      resolveEffectiveNextBillingDate(
        {
          startDate: "2026-01-10",
          nextBillingDate: "2026-12-10",
          billingCycle: "monthly",
          status: "active",
        },
        "2026-12-22",
      ),
    ).toBe("2027-01-10");

    // Manual override to 2027-01-03 stays intact
    expect(
      resolveEffectiveNextBillingDate(
        {
          startDate: "2026-01-10",
          nextBillingDate: "2027-01-03",
          billingCycle: "monthly",
          status: "active",
        },
        "2026-12-22",
      ),
    ).toBe("2027-01-03");
  });

  it("detects subscriptions due within 7 days only when active", () => {
    expect(diffCalendarDays("2026-12-22", "2026-12-29")).toBe(7);
    expect(
      isSubscriptionDueSoon({ nextBillingDate: "2026-12-22", status: "active" }, "2026-12-22"),
    ).toBe(true);
    expect(
      isSubscriptionDueSoon({ nextBillingDate: "2026-12-29", status: "active" }, "2026-12-22"),
    ).toBe(true);
    expect(
      isSubscriptionDueSoon({ nextBillingDate: "2026-12-30", status: "active" }, "2026-12-22"),
    ).toBe(false);
    expect(
      isSubscriptionDueSoon({ nextBillingDate: "2026-12-21", status: "active" }, "2026-12-22"),
    ).toBe(false);
    expect(
      isSubscriptionDueSoon({ nextBillingDate: "2026-12-24", status: "cancelled" }, "2026-12-22"),
    ).toBe(false);
  });
});

describe("yearly-to-monthly conversion and active subscription totals", () => {
  it("converts yearly subscription amount to rounded monthly cents", () => {
    expect(calculateMonthlyEquivalentCents(2100, "monthly")).toBe(2100);
    expect(calculateMonthlyEquivalentCents(12000, "yearly")).toBe(1000);
    expect(calculateMonthlyEquivalentCents(9900, "yearly")).toBe(825);
    expect(calculateMonthlyEquivalentCents(10000, "yearly")).toBe(833); // 10000 / 12 = 833.33 -> 833
  });

  it("sums only active subscriptions in monthly equivalent total", () => {
    const total = calculateActiveMonthlyTotalCents([
      { amountCents: 2100, billingCycle: "monthly", status: "active" },
      { amountCents: 9900, billingCycle: "yearly", status: "active" }, // 825
      { amountCents: 36000, billingCycle: "yearly", status: "active" }, // 3000
      { amountCents: 5000, billingCycle: "monthly", status: "cancelled" }, // excluded
    ]);
    expect(total).toBe(2100 + 825 + 3000);
  });
});

describe("monthly dashboard aggregation", () => {
  const categories = [
    { id: 1, name: "餐饮", color: "#f97316" },
    { id: 2, name: "数码", color: "#6366f1" },
    { id: 3, name: "娱乐", color: "#8b5cf6" },
  ];

  const purchases = [
    { id: 1, amountCents: 6800, categoryId: 1, purchaseDate: "2026-12-03" },
    { id: 2, amountCents: 18900, categoryId: 2, purchaseDate: "2026-12-10" },
    { id: 3, amountCents: 10000, categoryId: 1, purchaseDate: "2026-11-18" },
  ];

  const subscriptions = [
    {
      id: 1,
      amountCents: 2100,
      billingCycle: "monthly" as const,
      startDate: "2026-10-25",
      nextBillingDate: "2026-12-25",
      status: "active" as const,
      categoryId: 2,
    },
    {
      id: 2,
      amountCents: 12000,
      billingCycle: "yearly" as const,
      startDate: "2025-12-15",
      nextBillingDate: "2026-12-15",
      status: "active" as const,
      categoryId: 3,
    },
    {
      id: 3,
      amountCents: 30000,
      billingCycle: "yearly" as const,
      startDate: "2026-06-01",
      nextBillingDate: "2027-06-01",
      status: "active" as const,
      categoryId: 2,
    },
    {
      id: 4,
      amountCents: 2500,
      billingCycle: "monthly" as const,
      startDate: "2026-01-01",
      nextBillingDate: "2026-12-01",
      status: "cancelled" as const,
      categoryId: 3,
    },
  ];

  it("checks whether subscriptions are due in a specific month", () => {
    const refDate = "2026-12-22";
    expect(isSubscriptionDueInMonth(subscriptions[0], "2026-09", refDate)).toBe(false);
    expect(isSubscriptionDueInMonth(subscriptions[0], "2026-10", refDate)).toBe(true);
    expect(isSubscriptionDueInMonth(subscriptions[0], "2026-12", refDate)).toBe(true);

    // Yearly subscription due only on anniversary month (December), even after rolling to 2027-12-15
    expect(isSubscriptionDueInMonth(subscriptions[1], "2026-11", refDate)).toBe(false);
    expect(isSubscriptionDueInMonth(subscriptions[1], "2026-12", refDate)).toBe(true);

    // Yearly subscription started 2026-06 is not due in 2026-12
    expect(isSubscriptionDueInMonth(subscriptions[2], "2026-12", refDate)).toBe(false);
    expect(isSubscriptionDueInMonth(subscriptions[2], "2026-06", refDate)).toBe(true);

    // Cancelled subscription never due
    expect(isSubscriptionDueInMonth(subscriptions[3], "2026-12", refDate)).toBe(false);
  });

  it("aligns monthly due calculation with manual nextBillingDate overrides", () => {
    const refDate = "2026-12-22";

    // Yearly subscription started in June but manually overridden to bill on 2026-12-25
    const manualYearly = {
      id: 99,
      amountCents: 10000,
      billingCycle: "yearly" as const,
      startDate: "2026-06-01",
      nextBillingDate: "2026-12-25",
      status: "active" as const,
      categoryId: 2,
    };
    expect(isSubscriptionDueSoon(manualYearly, refDate)).toBe(true);
    expect(isSubscriptionDueInMonth(manualYearly, "2026-12", refDate)).toBe(true);
    expect(isSubscriptionDueInMonth(manualYearly, "2026-06", refDate)).toBe(false);
    expect(isSubscriptionDueInMonth(manualYearly, "2027-12", refDate)).toBe(true);

    const summary = calculateMonthlyDashboardSummary({
      targetMonth: "2026-12",
      purchases: [],
      subscriptions: [manualYearly],
      categories,
      referenceDate: refDate,
    });
    expect(summary.subscriptionTotalCents).toBe(10000);
    expect(summary.dueSubscriptionCount).toBe(1);

    // Deferred monthly trial: started 2026-12-01, first billing manually set to 2027-02-15
    const deferredMonthly = {
      startDate: "2026-12-01",
      nextBillingDate: "2027-02-15",
      billingCycle: "monthly" as const,
      status: "active" as const,
    };
    expect(isSubscriptionDueInMonth(deferredMonthly, "2026-12", refDate)).toBe(false);
    expect(isSubscriptionDueInMonth(deferredMonthly, "2027-01", refDate)).toBe(false);
    expect(isSubscriptionDueInMonth(deferredMonthly, "2027-02", refDate)).toBe(true);

    // Future start date does not bill before startDate/nextBillingDate
    const futureSub = {
      startDate: "2027-01-05",
      nextBillingDate: "2027-01-05",
      billingCycle: "monthly" as const,
      status: "active" as const,
    };
    expect(isSubscriptionDueInMonth(futureSub, "2026-12", refDate)).toBe(false);
    expect(isSubscriptionDueInMonth(futureSub, "2027-01", refDate)).toBe(true);
  });

  it("computes total spend, category breakdown, type split, and 12-month trend", () => {
    const summary = calculateMonthlyDashboardSummary({
      targetMonth: "2026-12",
      purchases,
      subscriptions,
      categories,
      trendMonths: 12,
      referenceDate: "2026-12-22",
    });

    // Purchases in 2026-12: 6800 + 18900 = 25700
    // Due subs in 2026-12: 2100 (monthly) + 12000 (yearly Dec) = 14100
    expect(summary.purchaseTotalCents).toBe(25700);
    expect(summary.purchaseCount).toBe(2);
    expect(summary.subscriptionTotalCents).toBe(14100);
    expect(summary.dueSubscriptionCount).toBe(2);
    expect(summary.totalCents).toBe(39800);

    // Previous month (2026-11): 10000 purchase + 2100 monthly sub = 12100
    expect(summary.previousMonthTotalCents).toBe(12100);

    // Category breakdown sorted desc: 数码 (18900 + 2100 = 21000), 娱乐 (12000), 餐饮 (6800)
    expect(summary.categoryBreakdown.map((c) => [c.categoryName, c.totalCents])).toEqual([
      ["数码", 21000],
      ["娱乐", 12000],
      ["餐饮", 6800],
    ]);

    expect(summary.typeBreakdown.purchaseCents).toBe(25700);
    expect(summary.typeBreakdown.subscriptionCents).toBe(14100);
    expect(summary.typeBreakdown.purchasePercentage).toBe(64.6);
    expect(summary.typeBreakdown.subscriptionPercentage).toBe(35.4);

    // 12-month trend ends on 2026-12
    expect(summary.monthlyTrend).toHaveLength(12);
    expect(summary.monthlyTrend[0].month).toBe("2026-01");
    expect(summary.monthlyTrend[11].month).toBe("2026-12");
    expect(summary.monthlyTrend[11].totalCents).toBe(39800);
    // 2026-06 includes yearly sub #3 (30000)
    const june = summary.monthlyTrend.find((m) => m.month === "2026-06");
    expect(june?.subscriptionCents).toBe(30000);
    // Recent months helper sanity check across year boundary
    expect(getRecentYearMonths("2026-02", 4)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("distinguishes empty subscriptions from empty filter matches and detects empty dashboard", () => {
    expect(getSubscriptionEmptyState(0, 0)).toBe("no_subscriptions");
    expect(getSubscriptionEmptyState(3, 0)).toBe("no_matches");
    expect(getSubscriptionEmptyState(3, 1)).toBe("none");

    expect(
      isDashboardEmpty({
        hasAnyRecords: false,
        totalCents: 0,
        previousMonthTotalCents: 0,
        activeMonthlyTotalCents: 0,
        dueSoonCount: 0,
        monthlyTrend: [{ totalCents: 0 }],
      }),
    ).toBe(true);
    expect(
      isDashboardEmpty({
        hasAnyRecords: true,
        totalCents: 0,
        previousMonthTotalCents: 0,
        activeMonthlyTotalCents: 0,
        dueSoonCount: 0,
        monthlyTrend: [{ totalCents: 0 }],
      }),
    ).toBe(false);
    expect(
      isDashboardEmpty({
        totalCents: 0,
        previousMonthTotalCents: 0,
        activeMonthlyTotalCents: 0,
        dueSoonCount: 0,
        monthlyTrend: [{ totalCents: 0 }, { totalCents: 100 }],
      }),
    ).toBe(false);
  });
});
