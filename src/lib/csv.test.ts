import { describe, expect, it } from "vitest";
import { escapeCsvCell, formatPurchasesCsv, formatSubscriptionsCsv } from "./csv";

describe("CSV export formatting", () => {
  it("escapes commas, quotes, and newlines per RFC 4180", () => {
    expect(escapeCsvCell("普通文本")).toBe("普通文本");
    expect(escapeCsvCell("咖啡,甜点")).toBe('"咖啡,甜点"');
    expect(escapeCsvCell('含"引号"商品')).toBe('"含""引号""商品"');
    expect(escapeCsvCell("第一行\n第二行")).toBe('"第一行\n第二行"');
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
      "名称,金额(元),分类,日期,购买渠道,备注",
      '精品咖啡豆,68.50,餐饮,2026-12-02,淘宝,"备注,含逗号"',
    ]);
  });

  it("formats subscriptions CSV with localized cycle and status labels", () => {
    const csv = formatSubscriptionsCsv([
      {
        name: "iCloud+",
        amountCents: 2100,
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
      "名称,金额(元),周期,开始日期,下次扣费日,状态,分类,备注",
      "iCloud+,21.00,月付,2026-01-24,2026-12-24,在用,数码,",
      "视频 VIP,198.00,年付,2025-05-01,2026-05-01,已取消,娱乐,已停用",
    ]);
  });
});
