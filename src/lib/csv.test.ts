import { describe, expect, it } from "vitest";
import { escapeCsvCell, formatPurchasesCsv, formatSubscriptionsCsv } from "./csv";

describe("CSV export formatting", () => {
  it("escapes commas, quotes, and newlines per RFC 4180", () => {
    expect(escapeCsvCell("普通文本")).toBe("普通文本");
    expect(escapeCsvCell("咖啡,甜点")).toBe('"咖啡,甜点"');
    expect(escapeCsvCell('含"引号"商品')).toBe('"含""引号""商品"');
    expect(escapeCsvCell("第一行\n第二行")).toBe('"第一行\n第二行"');
  });

  it("neutralizes spreadsheet formula injection prefixes including after leading whitespace", () => {
    expect(escapeCsvCell("=1+1")).toBe("'=1+1");
    expect(escapeCsvCell(" =1+1")).toBe("' =1+1");
    expect(escapeCsvCell("@SUM(1,1)")).toBe('"\'@SUM(1,1)"');
    expect(escapeCsvCell("-100+20")).toBe("'-100+20");
    expect(escapeCsvCell("+cmd|' /C calc'!A0,1")).toBe('"\'+cmd|\' /C calc\'!A0,1"');
    expect(escapeCsvCell("\t=HYPERLINK()")).toBe("'\t=HYPERLINK()");
    expect(escapeCsvCell("\r=1+1")).toBe('"\'\r=1+1"');
    expect(escapeCsvCell("\x00=1+1")).toBe("'\x00=1+1");
    expect(escapeCsvCell("\x01+cmd")).toBe("'\x01+cmd");
    expect(escapeCsvCell("\x1b-10")).toBe("'\x1b-10");
    expect(escapeCsvCell("\x0b@SUM(1,1)")).toBe('"\'\x0b@SUM(1,1)"');
    expect(escapeCsvCell("\x00\t=1+1")).toBe("'\x00\t=1+1");

    const csv = formatPurchasesCsv([
      {
        name: "=1+1",
        amountCents: 1234,
        categoryName: "餐饮",
        purchaseDate: "2026-12-22",
        channel: "@SUM(1,1)",
        note: "+cmd|' /C calc'!A0,1",
      },
    ]);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines[1]).toBe('\'=1+1,12.34,餐饮,2026-12-22,"\'@SUM(1,1)","\'+cmd|\' /C calc\'!A0,1",,CNY,12.34,');
  });

  it("formats purchases CSV with UTF-8 BOM and Chinese headers", () => {
    const csv = formatPurchasesCsv([
      {
        name: "精品咖啡豆",
        amountCents: 6850,
        categoryName: "餐饮",
        purchaseDate: "2026-12-02",
        channel: "淘宝",
        note: "备注,含逗号",
      },
    ]);

    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines).toEqual([
      "名称,金额(元),分类,日期,购买渠道,备注,服务商,币种,原币金额,支付方式",
      '精品咖啡豆,68.50,餐饮,2026-12-02,淘宝,"备注,含逗号",,CNY,68.50,',
    ]);
  });

  it("formats subscriptions CSV with localized cycle and status labels", () => {
    const csv = formatSubscriptionsCsv([
      {
        name: "iCloud+",
        amountCents: 2100,
        provider: "Apple", currency: "USD", originalAmountCents: 300,
        paymentMethod: "PayPal", autoRenew: false, expired: true, trialEndDate: "2026-01-31",
        billingCycle: "monthly",
        startDate: "2026-01-24",
        nextBillingDate: "2026-12-24",
        status: "active",
        categoryName: "数码",
        note: "",
      },
      {
        name: "视频 VIP",
        amountCents: 19800,
        billingCycle: "yearly",
        startDate: "2025-05-01",
        nextBillingDate: "2026-05-01",
        status: "cancelled",
        categoryName: "娱乐",
        note: "已停用",
      },
    ]);

    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines).toEqual([
      "名称,金额(元),周期,开始日期,下次扣费日/到期日,状态,分类,备注,服务商,币种,原币金额,支付方式,自动续费,试用截止日",
      "iCloud+,21.00,月付,2026-01-24,2026-12-24,已到期,数码,,Apple,USD,3.00,PayPal,否,2026-01-31",
      "视频 VIP,198.00,年付,2025-05-01,2026-05-01,已取消,娱乐,已停用,,CNY,198.00,,是,",
    ]);
  });
});

it("exports whole yen without decimals", () => {
  expect(formatPurchasesCsv([{
    name: "月卡", purchaseDate: "2026-12-01", amountCents: 5000, categoryName: "其他",
    channel: "", note: "", currency: "JPY", originalAmountCents: 100000,
  }])).toContain(",JPY,1000,");
});
