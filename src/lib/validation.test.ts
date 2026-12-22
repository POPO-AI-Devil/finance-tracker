import { describe, expect, it } from "vitest";
import {
  MAX_AMOUNT_CENTS,
  validateCategoryPayload,
  validatePurchasePayload,
  validateSubscriptionPayload,
} from "./validation";

describe("payload validation and safe amount bounds", () => {
  it("rejects unsafe integers and oversized amounts", () => {
    const basePurchase = {
      name: "测试商品",
      categoryId: 1,
      purchaseDate: "2026-12-22",
      channel: "京东",
      note: "",
    };

    expect(validatePurchasePayload({ ...basePurchase, amountCents: 1e25 }).ok).toBe(false);
    expect(
      validatePurchasePayload({ ...basePurchase, amountCents: Number.MAX_SAFE_INTEGER + 1 }).ok,
    ).toBe(false);
    expect(
      validatePurchasePayload({ ...basePurchase, amountCents: MAX_AMOUNT_CENTS + 1 }).ok,
    ).toBe(false);
    expect(validatePurchasePayload({ ...basePurchase, amountCents: 12.5 }).ok).toBe(false);
    expect(validatePurchasePayload({ ...basePurchase, amountYuan: "999999999999" }).ok).toBe(false);
    expect(validatePurchasePayload({ ...basePurchase, amountCents: MAX_AMOUNT_CENTS }).ok).toBe(true);
  });

  it("rejects array request bodies and invalid subscription date order", () => {
    expect(validatePurchasePayload([]).ok).toBe(false);
    expect(validateCategoryPayload([]).ok).toBe(false);
    expect(validateSubscriptionPayload([]).ok).toBe(false);

    const badDates = validateSubscriptionPayload({
      name: "测试订阅",
      amountCents: 1000,
      billingCycle: "monthly",
      startDate: "2026-12-22",
      nextBillingDate: "2026-12-01",
      status: "active",
      categoryId: 1,
      note: "",
    });
    expect(badDates.ok).toBe(false);
  });
});
