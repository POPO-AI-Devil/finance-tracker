import { describe, expect, it } from "vitest";
import { escapeLikePattern } from "./queries";
import {
  buildSafeCsvFilename,
  MAX_AMOUNT_CENTS,
  parseMonthQueryParam,
  parsePurchaseFilterParams,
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

  it("validates query filter parameters and builds safe CSV filenames", () => {
    expect(parseMonthQueryParam(new URLSearchParams("month=2026-12"))).toEqual({
      ok: true,
      data: { month: "2026-12" },
    });
    expect(parseMonthQueryParam(new URLSearchParams("month=2026-13")).ok).toBe(false);
    expect(
      parseMonthQueryParam(new URLSearchParams("month=2026-12\r\nX-Inject: 1")).ok,
    ).toBe(false);

    expect(
      parsePurchaseFilterParams(new URLSearchParams('month=bad"name;x=1')).ok,
    ).toBe(false);
    expect(
      parsePurchaseFilterParams(new URLSearchParams("categoryId=abc")).ok,
    ).toBe(false);
    expect(
      parsePurchaseFilterParams(new URLSearchParams("categoryId=0")).ok,
    ).toBe(false);
    expect(
      parsePurchaseFilterParams(new URLSearchParams("month=2026-12&categoryId=3&search=键盘")),
    ).toEqual({
      ok: true,
      data: { month: "2026-12", categoryId: 3, search: "键盘" },
    });

    expect(buildSafeCsvFilename("purchases", 'bad"name;\r\n')).toBe("purchases-badname.csv");
    expect(buildSafeCsvFilename("purchases", "2026-12")).toBe("purchases-2026-12.csv");
  });

  it("escapes SQLite LIKE wildcards % and _", () => {
    expect(escapeLikePattern("100%_off\\test")).toBe("100\\%\\_off\\\\test");
  });
});

it("rejects malformed thousands separators for both payment amounts", () => {
  const base = { name: "API", categoryId: 1, purchaseDate: "2026-02-01" };
  for (const amount of ["1,23", ",123", "12,,345", "1,234,56", "12.3,4", "10,"]) {
    expect(validatePurchasePayload({ ...base, amount }).ok).toBe(false);
    expect(validatePurchasePayload({ ...base, currency: "USD", originalAmount: amount, amountCents: 100 }).ok).toBe(false);
  }
  expect(validatePurchasePayload({ ...base, amount: "1,234.56" })).toMatchObject({ data: { amountCents: 123456 } });
});

it.each(["JPY", "KRW"])("requires whole original units for %s", currency => {
  const base = { name: "API", categoryId: 1, purchaseDate: "2026-02-01", currency, amountCents: 100 };
  expect(validatePurchasePayload({ ...base, originalAmount: "0.01" }).ok).toBe(false);
  expect(validatePurchasePayload({ ...base, originalAmountCents: 101 }).ok).toBe(false);
  expect(validatePurchasePayload({ ...base, originalAmount: "1,200" })).toMatchObject({
    data: { originalAmountCents: 120000 },
  });
});
