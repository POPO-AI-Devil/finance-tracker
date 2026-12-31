import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EMPTY_PURCHASE_FILTERS } from "@/lib/purchase-filter-request";
import type { CategoryWithUsage, PurchaseItem, PurchasePageResult } from "@/lib/queries";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

import { PurchasesClient } from "./PurchasesClient";

const SAMPLE_CATEGORIES: CategoryWithUsage[] = [
  {
    id: 1,
    name: "数码",
    color: "#3b82f6",
    isPreset: true,
    isProtected: false,
    sortOrder: 1,
    purchaseCount: 2,
    subscriptionCount: 0,
  },
];

const LONG_NAME =
  "超长测试商品名称用于验证单行平铺省略与悬浮提示绝不换行撑高行高-MacBook Pro 16 M4 Max 顶配定制版";
const LONG_PROVIDER = "超长测试商户服务商有限公司北京旗舰店官方直营频道";
const LONG_NOTE =
  "超长备注信息用于验证备注列单行截断且与右侧实付金额保持清晰留白绝不互相碰撞粘连";

const SAMPLE_ITEMS: PurchaseItem[] = [
  {
    id: 1,
    name: LONG_NAME,
    amountCents: 2899900,
    currency: "CNY",
    originalAmountCents: 2899900,
    provider: LONG_PROVIDER,
    paymentMethod: "信用卡",
    categoryId: 1,
    categoryName: "数码",
    categoryColor: "#3b82f6",
    purchaseDate: "2026-10-18",
    channel: "官网/App",
    note: LONG_NOTE,
    createdAt: "2026-10-18T00:00:00.000Z",
    updatedAt: "2026-10-18T00:00:00.000Z",
  },
  {
    id: 2,
    name: "火山生图模型",
    amountCents: 5000,
    currency: "USD",
    originalAmountCents: 700,
    provider: "",
    paymentMethod: "微信",
    categoryId: 1,
    categoryName: "数码",
    categoryColor: "#3b82f6",
    purchaseDate: "2026-10-19",
    channel: "",
    note: "",
    createdAt: "2026-10-19T00:00:00.000Z",
    updatedAt: "2026-10-19T00:00:00.000Z",
  },
];

const SAMPLE_PAGE: PurchasePageResult = {
  items: SAMPLE_ITEMS,
  totalCount: 2,
  totalCents: 2904900,
  page: 1,
  pageSize: 20,
  totalPages: 1,
};

describe("PurchasesClient flat table layout", () => {
  it("renders table-fixed with split 商品名称 and 商户 columns, ordered with 实付金额 before 操作", () => {
    const html = renderToStaticMarkup(
      React.createElement(PurchasesClient, {
        initialPageData: SAMPLE_PAGE,
        initialProviders: [LONG_PROVIDER],
        initialPaymentMethods: ["信用卡", "微信"],
        initialMonths: ["2026-10"],
        initialLatestPurchase: SAMPLE_ITEMS[0],
        categories: SAMPLE_CATEGORIES,
        initialFilters: EMPTY_PURCHASE_FILTERS,
      }),
    );

    expect(html).toContain("table-fixed");
    expect(html).toContain("<colgroup>");
    expect(html).not.toContain("商品与商户");

    const headerOrder = [
      "日期",
      "商品名称",
      "商户",
      "分类",
      "渠道",
      "支付方式",
      "备注",
      "实付金额",
      "操作",
    ];
    let prevIdx = -1;
    for (const label of headerOrder) {
      const idx = html.indexOf(`>${label}</th>`);
      expect(idx).toBeGreaterThan(prevIdx);
      prevIdx = idx;
    }

    // Long text uses single-line truncate + title attribute; merchantTitle is pure provider
    expect(html).toContain(`title="${LONG_NAME}"`);
    expect(html).toContain(`title="${LONG_PROVIDER}"`);
    expect(html).not.toContain(`title="${LONG_PROVIDER} · 信用卡"`);
    expect(html).toContain(`title="${LONG_NOTE}"`);
    expect(html).toContain("truncate");
    expect(html).toContain("¥28,999.00");
    // Regression: provider="" with paymentMethod="微信" remains visible in 支付方式 column
    expect(html).toContain('title="微信"');
    expect(html).toContain(">微信</td>");
    expect(html).toContain(">信用卡</td>");
    // Foreign currency detail stays in tooltip rather than stacking a second row
    expect(html).toContain("¥50.00（原币 USD 7.00）");
    // Fallback em-dash when provider/channel/note is empty
    expect(html).toContain("—");
    // Page header keeps CSV export and exactly one primary "+ 记一笔" button
    expect(html).toContain("导出 CSV");
    const quickAddButtonMatches = html.match(/<span>记一笔<\/span>/g) ?? [];
    expect(quickAddButtonMatches).toHaveLength(1);
    // Zero sub-12px font utility classes
    expect(html).not.toMatch(/text-\[1[01](?:\.\d+)?px\]/);
  });
});
