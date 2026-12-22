import { describe, expect, it } from "vitest";
import {
  buildSubscriptionsExportUrl,
  matchesSubscriptionFilter,
} from "./finance";
import { escapeLikePattern } from "./queries";
import {
  buildSafeCsvFilename,
  MAX_AMOUNT_CENTS,
  MAX_BATCH_IDS,
  MAX_FILTER_TEXT_LENGTH,
  mergeExpensePatch,
  parseDashboardQueryParams,
  parseMonthQueryParam,
  parsePurchaseFilterParams,
  parsePurchasePaginationParams,
  parseSubscriptionFilterParams,
  parseYearQueryParam,
  validateBatchPayload,
  validateBudgetBatchPayload,
  validateBudgetPayload,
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

it("preserves omitted fields on legacy PATCH and allows explicit changes", () => {
  const payment = { name: "API", categoryId: 1, note: "", amountCents: 710,
    currency: "USD", originalAmountCents: 100, provider: "OpenAI", paymentMethod: "PayPal" };
  const existing = { ...payment, startDate: "2026-01-01", billingCycle: "monthly" as const,
    nextBillingDate: "2026-02-01", status: "active" as const, autoRenew: false, trialEndDate: "2026-01-07" };
  expect(validateSubscriptionPayload(mergeExpensePatch(existing, { name: "新名称" }))).toEqual({
    ok: true, data: { ...existing, name: "新名称" },
  });
  expect(validateSubscriptionPayload(mergeExpensePatch(existing, {
    provider: "", trialEndDate: null, autoRenew: true, paymentMethod: "",
  }))).toMatchObject({ data: { provider: "", trialEndDate: null, autoRenew: true, paymentMethod: "" } });

  const purchase = { ...payment, purchaseDate: "2026-01-01", channel: "" };
  expect(validatePurchasePayload(mergeExpensePatch(purchase, { amount: "8.20", originalAmount: "1.10" })))
    .toMatchObject({ data: { ...purchase, amountCents: 820, originalAmountCents: 110 } });
  expect(validatePurchasePayload(mergeExpensePatch(purchase, { currency: "EUR" })).ok).toBe(false);
});

it("parses subscription export filter parameters and builds export URLs", () => {
  expect(parseSubscriptionFilterParams(new URLSearchParams())).toEqual({
    ok: true,
    data: { provider: undefined, status: undefined },
  });
  expect(
    parseSubscriptionFilterParams(new URLSearchParams("provider=%20OpenAI%20&status=dueSoon")),
  ).toEqual({
    ok: true,
    data: { provider: "OpenAI", status: "dueSoon" },
  });
  expect(
    parseSubscriptionFilterParams(new URLSearchParams("status=expired")),
  ).toEqual({
    ok: true,
    data: { provider: undefined, categoryId: undefined, search: undefined, status: "expired" },
  });
  expect(
    parseSubscriptionFilterParams(new URLSearchParams("status=invalid")).ok,
  ).toBe(false);
  expect(
    parseSubscriptionFilterParams(new URLSearchParams("categoryId=2&search=%20iCloud%20")),
  ).toEqual({
    ok: true,
    data: { provider: undefined, categoryId: 2, search: "iCloud", status: undefined },
  });

  expect(buildSubscriptionsExportUrl({ provider: "", status: "all" })).toBe(
    "/api/export/subscriptions",
  );
  expect(buildSubscriptionsExportUrl({ provider: "OpenAI", status: "cancelled" })).toBe(
    "/api/export/subscriptions?provider=OpenAI&status=cancelled",
  );
  expect(buildSubscriptionsExportUrl({ provider: "", status: "dueSoon" })).toBe(
    "/api/export/subscriptions?status=dueSoon",
  );
});

it("matches subscription status filters consistently", () => {
  const active = { status: "active" as const, expired: false, dueSoon: false, provider: "OpenAI" };
  const dueSoon = { status: "active" as const, expired: false, dueSoon: true, provider: "OpenAI" };
  const expired = { status: "active" as const, expired: true, dueSoon: false, provider: "OpenAI" };
  const cancelled = { status: "cancelled" as const, expired: false, dueSoon: false, provider: "Apple" };

  expect(matchesSubscriptionFilter(active, { status: "active" })).toBe(true);
  expect(matchesSubscriptionFilter(expired, { status: "active" })).toBe(false);
  expect(matchesSubscriptionFilter(dueSoon, { status: "dueSoon" })).toBe(true);
  expect(matchesSubscriptionFilter(active, { status: "dueSoon" })).toBe(false);
  expect(matchesSubscriptionFilter(cancelled, { status: "cancelled" })).toBe(true);
  expect(matchesSubscriptionFilter(cancelled, { provider: "OpenAI", status: "all" })).toBe(false);
});

it("strictly rejects non-numeric categoryId, non-string note/channel/nextBillingDate, and invalid category colors", () => {
  const basePurchase = {
    name: "咖啡",
    amountCents: 3000,
    categoryId: 1,
    purchaseDate: "2026-12-22",
    channel: "线下",
    note: "备注",
  };
  const baseSub = {
    name: "Cloud",
    amountCents: 2000,
    billingCycle: "monthly" as const,
    startDate: "2026-12-01",
    nextBillingDate: "2027-01-01",
    status: "active" as const,
    categoryId: 1,
    note: "订阅备注",
  };

  for (const badCategoryId of [true, false, "1", [1], null, 1.5, 0, -1]) {
    expect(validatePurchasePayload({ ...basePurchase, categoryId: badCategoryId }).ok).toBe(false);
    expect(validateSubscriptionPayload({ ...baseSub, categoryId: badCategoryId }).ok).toBe(false);
  }

  for (const badText of [123, true, null, ["x"], { a: 1 }]) {
    expect(validatePurchasePayload({ ...basePurchase, note: badText }).ok).toBe(false);
    expect(validatePurchasePayload({ ...basePurchase, channel: badText }).ok).toBe(false);
    expect(validateSubscriptionPayload({ ...baseSub, note: badText }).ok).toBe(false);
    expect(validateSubscriptionPayload({ ...baseSub, nextBillingDate: badText }).ok).toBe(false);
  }

  for (const badColor of ["red", "#fff", "#12345g", "", null, 123, true]) {
    expect(validateCategoryPayload({ name: "测试", color: badColor }).ok).toBe(false);
  }

  expect(validateCategoryPayload({ name: "测试" })).toEqual({
    ok: true,
    data: { name: "测试", color: "#64748b" },
  });
  expect(validateCategoryPayload({ name: "测试", color: " #4f46e5 " })).toEqual({
    ok: true,
    data: { name: "测试", color: "#4f46e5" },
  });
});

describe("budget and dashboard/annual query validation", () => {
  it("validates single and batch budget payloads", () => {
    expect(validateBudgetPayload({ categoryId: null, month: null, amountYuan: "5,000.50" })).toEqual({
      ok: true,
      data: { categoryId: null, month: null, amountCents: 500050 },
    });
    expect(validateBudgetPayload({ categoryId: 2, month: "2026-12", amountCents: 120000 })).toEqual({
      ok: true,
      data: { categoryId: 2, month: "2026-12", amountCents: 120000 },
    });
    expect(validateBudgetPayload({ categoryId: 0, month: null, amountCents: 100 }).ok).toBe(false);
    expect(validateBudgetPayload({ categoryId: null, month: "2026-13", amountCents: 100 }).ok).toBe(false);
    expect(validateBudgetPayload({ categoryId: null, month: null, amountCents: 0 }).ok).toBe(false);
    expect(validateBudgetPayload({ categoryId: null, month: null, amountCents: -100 }).ok).toBe(false);

    expect(
      validateBudgetBatchPayload({
        month: "2026-12",
        items: [
          { categoryId: null, amountYuan: "6000" },
          { categoryId: 1, amountYuan: "" },
          { categoryId: 2, amountCents: 50000 },
        ],
      }),
    ).toEqual({
      ok: true,
      data: {
        month: "2026-12",
        items: [
          { categoryId: null, amountCents: 600000 },
          { categoryId: 1, amountCents: null },
          { categoryId: 2, amountCents: 50000 },
        ],
      },
    });

    // Duplicate scopes rejected
    expect(
      validateBudgetBatchPayload({
        month: null,
        items: [
          { categoryId: 1, amountCents: 1000 },
          { categoryId: 1, amountCents: 2000 },
        ],
      }).ok,
    ).toBe(false);
  });

  it("validates dashboard presets, custom date ranges, and annual year query params", () => {
    expect(parseDashboardQueryParams(new URLSearchParams())).toEqual({
      ok: true,
      data: { preset: "this_month" },
    });
    expect(parseDashboardQueryParams(new URLSearchParams("month=2026-12"))).toEqual({
      ok: true,
      data: { month: "2026-12" },
    });
    expect(parseDashboardQueryParams(new URLSearchParams("preset=last_12_months"))).toEqual({
      ok: true,
      data: { preset: "last_12_months" },
    });
    expect(
      parseDashboardQueryParams(new URLSearchParams("from=2026-01-01&to=2026-03-31")),
    ).toEqual({
      ok: true,
      data: { preset: "custom", from: "2026-01-01", to: "2026-03-31" },
    });

    expect(parseDashboardQueryParams(new URLSearchParams("preset=invalid")).ok).toBe(false);
    expect(parseDashboardQueryParams(new URLSearchParams("from=2026-03-31&to=2026-01-01")).ok).toBe(false);
    expect(parseDashboardQueryParams(new URLSearchParams("from=2026-02-29&to=2026-03-01")).ok).toBe(false);
    expect(parseDashboardQueryParams(new URLSearchParams("preset=this_month&from=2026-01-01&to=2026-01-31")).ok).toBe(false);

    expect(parseYearQueryParam(new URLSearchParams("year=2026"))).toEqual({
      ok: true,
      data: { year: 2026 },
    });
    expect(parseYearQueryParam(new URLSearchParams("year=abc")).ok).toBe(false);
    expect(parseYearQueryParam(new URLSearchParams("year=1800")).ok).toBe(false);
  });
});

it("validates extended purchase filter params, pagination bounds, and batch payloads", () => {
  expect(
    parsePurchaseFilterParams(
      new URLSearchParams(
        "note=咖啡&paymentMethod=支付宝&minAmount=10.50&maxAmount=100&startDate=2026-01-01&endDate=2026-12-31",
      ),
    ),
  ).toEqual({
    ok: true,
    data: {
      month: undefined,
      categoryId: undefined,
      provider: undefined,
      paymentMethod: "支付宝",
      search: undefined,
      note: "咖啡",
      minAmountCents: 1050,
      maxAmountCents: 10000,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    },
  });

  expect(
    parsePurchaseFilterParams(new URLSearchParams("minAmount=200&maxAmount=100")).ok,
  ).toBe(false);
  expect(
    parsePurchaseFilterParams(new URLSearchParams("startDate=2026-12-10&endDate=2026-12-01")).ok,
  ).toBe(false);
  expect(
    parsePurchaseFilterParams(new URLSearchParams("minAmount=-5")).ok,
  ).toBe(false);
  expect(
    parsePurchaseFilterParams(new URLSearchParams("startDate=2026-02-29")).ok,
  ).toBe(false);

  expect(parsePurchasePaginationParams(new URLSearchParams())).toEqual({
    ok: true,
    data: { page: 1, pageSize: 50 },
  });
  expect(parsePurchasePaginationParams(new URLSearchParams("page=3&pageSize=100"))).toEqual({
    ok: true,
    data: { page: 3, pageSize: 100 },
  });
  expect(parsePurchasePaginationParams(new URLSearchParams("page=0")).ok).toBe(false);
  expect(parsePurchasePaginationParams(new URLSearchParams("pageSize=201")).ok).toBe(false);

  expect(validateBatchPayload({ action: "updateCategory", ids: [1, 2, 1], categoryId: 3 })).toEqual({
    ok: true,
    data: { action: "updateCategory", ids: [1, 2], categoryId: 3 },
  });
  expect(validateBatchPayload({ action: "delete", ids: [5], confirm: true })).toEqual({
    ok: true,
    data: { action: "delete", ids: [5], confirm: true },
  });
  expect(validateBatchPayload({ action: "delete", ids: [] }).ok).toBe(false);
  expect(validateBatchPayload({ action: "delete", ids: [1, "2"] }).ok).toBe(false);
  expect(validateBatchPayload({ action: "updateCategory", ids: [1], categoryId: true }).ok).toBe(false);
  expect(
    validateBatchPayload({
      action: "delete",
      ids: Array.from({ length: MAX_BATCH_IDS + 1 }, (_, i) => i + 1),
    }).ok,
  ).toBe(false);
});

it("rejects NUL bytes in all text inputs and limits filter text parameters to 128 characters", () => {
  const basePurchase = {
    name: "咖啡",
    amountCents: 2000,
    categoryId: 1,
    purchaseDate: "2026-12-22",
    channel: "线下",
    provider: "Manner",
    paymentMethod: "微信",
    note: "备注",
  };
  const baseSub = {
    name: "Cloud",
    amountCents: 2000,
    billingCycle: "monthly" as const,
    startDate: "2026-12-01",
    nextBillingDate: "2027-01-01",
    status: "active" as const,
    categoryId: 1,
    provider: "AWS",
    paymentMethod: "信用卡",
    note: "备注",
  };

  for (const field of ["name", "channel", "provider", "paymentMethod", "note"] as const) {
    expect(validatePurchasePayload({ ...basePurchase, [field]: "abc\0def" }).ok).toBe(false);
  }
  for (const field of ["name", "provider", "paymentMethod", "note"] as const) {
    expect(validateSubscriptionPayload({ ...baseSub, [field]: "abc\0def" }).ok).toBe(false);
  }
  expect(validateCategoryPayload({ name: "分类\0" }).ok).toBe(false);

  expect(MAX_FILTER_TEXT_LENGTH).toBe(128);
  const ok128 = "a".repeat(128);
  const tooLong129 = "a".repeat(129);

  expect(
    parsePurchaseFilterParams(
      new URLSearchParams({
        search: ok128,
        note: ok128,
        provider: ok128,
        paymentMethod: ok128,
      }),
    ).ok,
  ).toBe(true);

  for (const key of ["search", "note", "provider", "paymentMethod"] as const) {
    expect(parsePurchaseFilterParams(new URLSearchParams({ [key]: tooLong129 })).ok).toBe(false);
    expect(parsePurchaseFilterParams(new URLSearchParams({ [key]: "abc\0def" })).ok).toBe(false);
  }

  expect(
    parseSubscriptionFilterParams(new URLSearchParams({ search: ok128, provider: ok128 })).ok,
  ).toBe(true);
  for (const key of ["search", "provider"] as const) {
    expect(parseSubscriptionFilterParams(new URLSearchParams({ [key]: tooLong129 })).ok).toBe(false);
    expect(parseSubscriptionFilterParams(new URLSearchParams({ [key]: "abc\0def" })).ok).toBe(false);
  }
});
