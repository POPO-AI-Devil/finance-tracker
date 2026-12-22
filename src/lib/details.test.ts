import { expect, it } from "vitest";
import { calculateMonthlyDashboardSummary, isSubscriptionDueInMonth, resolveEffectiveNextBillingDate } from "./finance";
import { validatePurchasePayload, validateSubscriptionPayload } from "./validation";
import { enrichSubscriptionRow } from "./queries";

const purchase = { id: 1, name: "API", categoryId: 1, amountCents: 710, purchaseDate: "2026-02-01", provider: "Cloud" };
const sub = {
  ...purchase, startDate: "2026-01-31", nextBillingDate: "2026-02-28",
  billingCycle: "monthly" as const, status: "active" as const,
  trialEndDate: "2026-02-28", autoRenew: true,
};

it("requires both amounts for foreign payments and normalizes CNY", () => {
  expect(validatePurchasePayload(purchase)).toMatchObject({ data: { currency: "CNY", originalAmountCents: 710 } });
  const usd = { ...purchase, currency: "USD" };
  expect(validatePurchasePayload(usd).ok).toBe(false);
  expect(validatePurchasePayload({ ...usd, amountCents: undefined, originalAmount: "1" }).ok).toBe(false);
  expect(validatePurchasePayload({ ...usd, originalAmount: "1.001" }).ok).toBe(false);
  expect(validatePurchasePayload({ ...usd, originalAmount: "1.01" })).toMatchObject({ data: { originalAmountCents: 101, amountCents: 710 } });
});

it("rejects invalid provider, payment, currency, trial and renewal values", () => {
  for (const fields of [{ provider: "云".repeat(61) }, { paymentMethod: [] }, { currency: "XYZ" },
    { trialEndDate: "2026-02-29" }, { trialEndDate: "2025-12-01" }, { autoRenew: "false" }]) {
    expect(validateSubscriptionPayload({ ...sub, ...fields }).ok).toBe(false);
  }
});

it("reminds on trial end independently of the billing schedule", () => {
  const row = enrichSubscriptionRow({
    ...sub, nextBillingDate: "2026-03-31", paymentMethod: "", currency: "CNY", originalAmountCents: 710,
    note: "", categoryName: "", categoryColor: "", createdAt: "", updatedAt: "",
  }, "2026-02-21");
  expect(row).toMatchObject({ inTrial: true, dueSoon: true, monthlyEquivalentCents: 0 });
});

it("skips trial charges through the last free day and restores the anchored day", () => {
  expect(isSubscriptionDueInMonth(sub, "2026-02", "2026-02-22")).toBe(false);
  expect(isSubscriptionDueInMonth({ ...sub, trialEndDate: "2026-03-30" }, "2026-03", "2026-02-22")).toBe(true);
});

it("stops rolling and charging after expiry", () => {
  const stopped = { ...sub, autoRenew: false, trialEndDate: null };
  expect(resolveEffectiveNextBillingDate(stopped, "2026-04-01")).toBe("2026-02-28");
  expect(isSubscriptionDueInMonth(stopped, "2026-03", "2026-02-21")).toBe(false);
  expect(isSubscriptionDueInMonth({ ...stopped, nextBillingDate: "2026-02-10" }, "2026-02", "2026-02-11")).toBe(false);
});

it("combines only payable CNY amounts by provider", () => {
  const summary = calculateMonthlyDashboardSummary({
    targetMonth: "2026-02", referenceDate: "2026-02-21", categories: [],
    purchases: [purchase], subscriptions: [sub, { ...sub, trialEndDate: null }],
  });
  expect(summary.providerBreakdown).toEqual([{ provider: "Cloud", totalCents: 1420 }]);
});
