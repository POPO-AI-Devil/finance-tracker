import { describe, expect, it } from "vitest";
import {
  buildPurchasesExportUrl,
  buildPurchasesQueryString,
  parsePurchasesUrlFilters,
} from "./purchase-filter-request";
import {
  applyLastPurchaseDefaults,
  resetFormForSaveAndContinue,
  type PurchaseEntryFormState,
} from "./quick-entry";
import { isEditableTarget, matchGlobalShortcut } from "./shortcuts";
import {
  buildExtendedSubscriptionsExportUrl,
  buildSubscriptionsQueryString,
  matchesExtendedSubscriptionFilter,
  parseSubscriptionsUrlFilters,
} from "./subscription-filters";

describe("quick entry helpers", () => {
  it("copies category, channel, provider, currency, paymentMethod and defaults date to today", () => {
    const base: PurchaseEntryFormState = {
      name: "",
      provider: "",
      paymentMethod: "",
      currency: "CNY",
      originalAmount: "10",
      amountYuan: "",
      categoryId: 1,
      purchaseDate: "2026-12-01",
      channel: "淘宝",
      note: "草稿",
    };

    const copied = applyLastPurchaseDefaults(
      base,
      {
        categoryId: 3,
        channel: "官网/App",
        provider: "OpenAI",
        currency: "USD",
        paymentMethod: "信用卡",
      },
      [1, 2, 3],
      1,
      "2026-12-22",
    );

    expect(copied).toEqual({
      name: "",
      provider: "OpenAI",
      paymentMethod: "信用卡",
      currency: "USD",
      originalAmount: "",
      amountYuan: "",
      categoryId: 3,
      purchaseDate: "2026-12-22",
      channel: "官网/App",
      note: "草稿",
    });

    const fallback = applyLastPurchaseDefaults(
      base,
      {
        categoryId: 999,
        channel: "线下",
        provider: "",
        currency: "CNY",
        paymentMethod: "微信",
      },
      [1, 2],
      1,
      "2026-12-22",
    );
    expect(fallback.categoryId).toBe(1);
  });

  it("resets only name, amounts, and note for save-and-continue", () => {
    const form: PurchaseEntryFormState = {
      name: "手冲咖啡豆",
      provider: "Manner",
      paymentMethod: "支付宝",
      currency: "USD",
      originalAmount: "9.50",
      amountYuan: "68.00",
      categoryId: 2,
      purchaseDate: "2026-12-20",
      channel: "线下",
      note: "中度烘焙",
    };

    expect(resetFormForSaveAndContinue(form)).toEqual({
      name: "",
      provider: "Manner",
      paymentMethod: "支付宝",
      currency: "USD",
      originalAmount: "",
      amountYuan: "",
      categoryId: 2,
      purchaseDate: "2026-12-20",
      channel: "线下",
      note: "",
    });
  });
});

describe("global keyboard shortcut matcher", () => {
  it("matches N, Shift+N, /, ?, and Esc correctly", () => {
    const buttonTarget = { tagName: "BUTTON" };
    expect(matchGlobalShortcut({ key: "n", target: buttonTarget }, { hasOpenModal: false })).toBe(
      "newPurchase",
    );
    expect(
      matchGlobalShortcut({ key: "N", shiftKey: true, target: buttonTarget }, { hasOpenModal: false }),
    ).toBe("newSubscription");
    expect(matchGlobalShortcut({ key: "/", target: buttonTarget }, { hasOpenModal: false })).toBe(
      "focusSearch",
    );
    expect(
      matchGlobalShortcut({ key: "?", shiftKey: true, target: buttonTarget }, { hasOpenModal: false }),
    ).toBe("openHelp");
    expect(
      matchGlobalShortcut(
        { key: "?", shiftKey: true, target: buttonTarget },
        { hasOpenModal: true, helpOpen: true },
      ),
    ).toBe("closeHelp");
    expect(
      matchGlobalShortcut(
        { key: "?", shiftKey: true, target: buttonTarget },
        { hasOpenModal: true, helpOpen: false },
      ),
    ).toBeNull();
    expect(
      matchGlobalShortcut({ key: "Escape", target: { tagName: "INPUT" } }, { hasOpenModal: true }),
    ).toBe("closeModal");
    expect(
      matchGlobalShortcut({ key: "n", target: buttonTarget }, { hasOpenModal: true }),
    ).toBeNull();
  });

  it("ignores shortcuts when focus is in an input, textarea, select, or contentEditable", () => {
    for (const target of [
      { tagName: "INPUT" },
      { tagName: "INPUT", type: "search" },
      { tagName: "TEXTAREA" },
      { tagName: "SELECT" },
      { tagName: "DIV", isContentEditable: true },
    ]) {
      expect(isEditableTarget(target)).toBe(true);
      expect(matchGlobalShortcut({ key: "n", target }, { hasOpenModal: false })).toBeNull();
      expect(matchGlobalShortcut({ key: "/", target }, { hasOpenModal: false })).toBeNull();
      expect(matchGlobalShortcut({ key: "?", target }, { hasOpenModal: false })).toBeNull();
    }

    // Checkbox / button controls allow shortcuts and modifier combos stay ignored
    expect(isEditableTarget({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(
      matchGlobalShortcut(
        { key: "n", ctrlKey: true, target: { tagName: "BODY" } },
        { hasOpenModal: false },
      ),
    ).toBeNull();
    expect(
      matchGlobalShortcut(
        { key: "n", isComposing: true, target: { tagName: "BODY" } },
        { hasOpenModal: false },
      ),
    ).toBeNull();
  });
});

describe("URL filter serialization and subscription extended matching", () => {
  it("serializes and parses purchase URL filters while keeping CSV export unpaginated", () => {
    const parsed = parsePurchasesUrlFilters(
      new URLSearchParams(
        "month=2026-12&categoryId=2&provider=OpenAI&paymentMethod=信用卡&search=API&note=充值&minAmount=10&maxAmount=500&startDate=2026-12-01&endDate=2026-12-31&page=3&pageSize=100",
      ),
    );
    expect(parsed).toMatchObject({
      month: "2026-12",
      categoryId: "2",
      provider: "OpenAI",
      paymentMethod: "信用卡",
      search: "API",
      note: "充值",
      minAmount: "10",
      maxAmount: "500",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      page: 3,
      pageSize: 100,
    });

    const qs = buildPurchasesQueryString(parsed);
    expect(qs).toContain("page=3");
    expect(qs).toContain("pageSize=100");
    const exportUrl = buildPurchasesExportUrl(parsed);
    expect(exportUrl).not.toContain("page=");
    expect(exportUrl).not.toContain("pageSize=");
    expect(exportUrl).toContain("paymentMethod=");
    expect(exportUrl).toContain("note=");
  });

  it("matches expired, category, and search filters on subscriptions and builds URL", () => {
    const expiredSub = {
      name: "Cloud Server",
      categoryId: 8,
      status: "active" as const,
      expired: true,
      dueSoon: false,
      provider: "阿里云",
    };
    const activeSub = {
      name: "iCloud+",
      categoryId: 8,
      status: "active" as const,
      expired: false,
      dueSoon: true,
      provider: "Apple",
    };

    expect(matchesExtendedSubscriptionFilter(expiredSub, { status: "expired" })).toBe(true);
    expect(matchesExtendedSubscriptionFilter(activeSub, { status: "expired" })).toBe(false);
    expect(
      matchesExtendedSubscriptionFilter(activeSub, { categoryId: 8, search: "icloud" }),
    ).toBe(true);

    const parsed = parseSubscriptionsUrlFilters(
      new URLSearchParams("provider=Apple&categoryId=8&search=iCloud&status=expired"),
    );
    expect(parsed).toEqual({
      provider: "Apple",
      categoryId: "8",
      search: "iCloud",
      status: "expired",
    });
    expect(buildSubscriptionsQueryString(parsed)).toBe(
      "provider=Apple&categoryId=8&search=iCloud&status=expired",
    );
    expect(buildExtendedSubscriptionsExportUrl(parsed)).toBe(
      "/api/export/subscriptions?provider=Apple&categoryId=8&search=iCloud&status=expired",
    );
  });
});
