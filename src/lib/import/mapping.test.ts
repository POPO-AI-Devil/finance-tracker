import { describe, expect, it } from "vitest";
import { PURCHASE_CSV_HEADERS, SUBSCRIPTION_CSV_HEADERS } from "@/lib/csv";
import {
  buildPurchaseExportMapping,
  detectCsvSource,
  guessGenericColumnMapping,
  parseAutoRenewText,
  parseBillingCycleText,
  parseSubscriptionStatusText,
  preserveColumnMappingForHeaders,
  readMappedCell,
} from "./mapping";

describe("CSV source detection, column mapping, and subscription field parsers", () => {
  it("auto-detects finance-tracker purchase and subscription CSV exports", () => {
    expect(detectCsvSource([...PURCHASE_CSV_HEADERS])).toBe("finance-purchases");
    expect(detectCsvSource(["名称", "金额(元)", "分类", "日期", "购买渠道", "备注"])).toBe(
      "finance-purchases",
    );
    expect(detectCsvSource([...SUBSCRIPTION_CSV_HEADERS])).toBe("finance-subscriptions");
    expect(
      detectCsvSource(["名称", "金额(元)", "周期", "开始日期", "下次扣费日", "状态", "分类", "备注"]),
    ).toBe("finance-subscriptions");
    expect(detectCsvSource(["交易时间", "商户", "金额", "备注"])).toBe("generic");
  });

  it("guesses generic column mapping across all 11 supported fields", () => {
    const headers = [
      "名称",
      "金额",
      "日期",
      "分类",
      "渠道",
      "服务商",
      "币种",
      "原币金额",
      "实付人民币",
      "支付方式",
      "备注",
    ];
    expect(guessGenericColumnMapping(headers)).toEqual({
      name: 0,
      amount: 1,
      date: 2,
      category: 3,
      channel: 4,
      provider: 5,
      currency: 6,
      originalAmount: 7,
      amountCny: 8,
      paymentMethod: 9,
      note: 10,
    });
    expect(guessGenericColumnMapping(["交易时间", "商户", "金额", "备注"])).toEqual({
      date: 0,
      provider: 1,
      amount: 2,
      note: 3,
    });
  });

  it("builds purchase export mapping and reverses formula neutralization", () => {
    const mapping = buildPurchaseExportMapping([...PURCHASE_CSV_HEADERS]);
    expect(mapping).toMatchObject({ name: 0, amountCny: 1, category: 2, date: 3, channel: 4 });
    expect(readMappedCell(["'=1+1"], 0, true)).toBe("=1+1");
    expect(readMappedCell(["'=1+1"], 0, false)).toBe("'=1+1");
  });

  it("parses subscription billing cycles, localized status labels, and autoRenew", () => {
    expect(parseBillingCycleText("月付")).toEqual({ ok: true, billingCycle: "monthly" });
    expect(parseBillingCycleText("年付")).toEqual({ ok: true, billingCycle: "yearly" });
    expect(parseBillingCycleText("周付")).toEqual({ ok: true, billingCycle: "weekly" });
    expect(parseBillingCycleText("季付")).toEqual({ ok: true, billingCycle: "quarterly" });
    expect(parseBillingCycleText("每 3 个月")).toEqual({
      ok: true,
      billingCycle: "custom",
      intervalMonths: 3,
    });
    expect(parseBillingCycleText("每 0 个月").ok).toBe(false);
    expect(parseBillingCycleText("双周付").ok).toBe(false);

    for (const label of ["在用", "已到期", "待试用", "试用中", ""]) {
      expect(parseSubscriptionStatusText(label)).toEqual({ ok: true, status: "active" });
    }
    expect(parseSubscriptionStatusText("已取消")).toEqual({ ok: true, status: "cancelled" });
    expect(parseSubscriptionStatusText("未知").ok).toBe(false);

    expect(parseAutoRenewText("是")).toEqual({ ok: true, autoRenew: true });
    expect(parseAutoRenewText("否")).toEqual({ ok: true, autoRenew: false });
    expect(parseAutoRenewText("maybe").ok).toBe(false);
  });

  it("preserves user column mappings across encoding changes", () => {
    const sameHeaders = ["Date", "Item", "Cost", "Extra"];
    expect(
      preserveColumnMappingForHeaders({
        prevMapping: { date: 0, name: 1, amount: 2, note: 3, channel: null },
        prevHeaders: sameHeaders,
        nextHeaders: sameHeaders,
        guessedMapping: { date: 0 },
      }),
    ).toEqual({ date: 0, name: 1, amount: 2, note: 3, channel: null });

    expect(
      preserveColumnMappingForHeaders({
        prevMapping: { date: 0, note: 3 },
        prevHeaders: ["Date", "鍟嗗搧", "閲戦", "Extra"],
        nextHeaders: ["Date", "名称", "金额", "Extra"],
        guessedMapping: { date: 0, name: 1, amount: 2 },
      }),
    ).toEqual({ date: 0, name: 1, amount: 2, note: 3 });
  });
});
