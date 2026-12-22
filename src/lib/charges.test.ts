import { expect, it } from "vitest";
import { calculateMonthlyDashboardSummary, calculateMonthlyEquivalentCents, dueDates, missingChargeDates, monthlyCharges, resolveEffectiveNextBillingDate } from "./finance";
import { validateSubscriptionPayload } from "./validation";
import { formatSubscriptionsCsv } from "./csv";

const sub = {
  id: 1, name: "API", amountCents: 1200, categoryId: 1, status: "active" as const,
  billingCycle: "quarterly" as const, startDate: "2023-11-30", nextBillingDate: "2024-02-29",
};

it("anchors quarterly and custom cycles through leap days and short months", () => {
  expect(dueDates(sub, "2024-01-01", "2024-05-31")).toEqual(["2024-02-29", "2024-05-30"]);
  const custom = { ...sub, billingCycle: "custom" as const, intervalMonths: 2, startDate: "2023-12-31" };
  expect(resolveEffectiveNextBillingDate(custom, "2024-03-01")).toBe("2024-04-30");
  expect(dueDates(custom, "2024-01-01", "2024-08-31")).toEqual(["2024-02-29","2024-04-30","2024-06-30","2024-08-31"]);
  expect(calculateMonthlyEquivalentCents(1001, "custom", 2)).toBe(501);
  expect(calculateMonthlyEquivalentCents(1001, "quarterly")).toBe(334);
  expect(validateSubscriptionPayload(custom).ok).toBe(true);
  for (const intervalMonths of [0, -1, 1.2, undefined]) {
    expect(validateSubscriptionPayload({ ...custom, intervalMonths }).ok).toBe(false);
  }
  expect(formatSubscriptionsCsv([{ ...custom, categoryName: "API", note: "" }])).toContain("每 2 个月");
});

it("counts weekly occurrences across years, excluding trial and expiry days", () => {
  const weekly = { ...sub, billingCycle: "weekly" as const, startDate: "2024-12-24", nextBillingDate: "2025-01-14" };
  expect(dueDates({ ...weekly, autoRenew: false, trialEndDate: weekly.startDate }, weekly.startDate, "2025-01-31"))
    .toEqual(["2024-12-31", "2025-01-07"]);
  expect(calculateMonthlyEquivalentCents(300, "weekly")).toBe(1300);
  const charges = [
    { subscriptionId: 1, dueDate: "2025-01-07", status: "paid" as const, amountCents: 320 },
    { subscriptionId: 1, dueDate: "2025-01-14", status: "pending" as const, amountCents: 200 },
    { subscriptionId: 1, dueDate: "2025-01-21", status: "skipped" as const, amountCents: 1200 },
  ];
  const summary = calculateMonthlyDashboardSummary({ targetMonth: "2025-01", referenceDate: "2025-01-21",
    subscriptions: [weekly], purchases: [], categories: [], charges });
  expect(summary.subscriptionTotals).toEqual({ paid: 320, pending: 200, estimated: 1200 });
  expect(summary.monthlyTrend.at(-1)?.totalCents).toBe(1720);
  expect(summary.categoryBreakdown[0].totalCents).toBe(1720);
  expect(monthlyCharges([{ ...weekly, status: "cancelled" }], charges, "2025-01", "2025-01-21").total).toBe(520);
});

it("respects a manually deferred renewal after syncing earlier charges", () => {
  const deferred = { ...sub, nextBillingDate: "2024-08-30", generatedThrough: "2024-03-01", updatedAt: "" };
  expect(missingChargeDates(deferred, "2024-08-31")).toEqual(["2024-08-30"]);
  expect(missingChargeDates({ ...deferred, status: "cancelled", generatedThrough: "",
    updatedAt: "2024-02-10T00:00:00Z" }, "2024-08-31")).toEqual(["2023-11-30"]);
});
