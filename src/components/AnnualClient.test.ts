import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import type { AnnualPayload } from "@/lib/queries";
import {
  AnnualClient,
  buildAnnualMonthDrilldownHref,
  findAnnualPeakMonth,
  formatAnnualMonthLabel,
  getAnnualYoyTone,
} from "./AnnualClient";

function makeAnnualPayload(empty = false): AnnualPayload {
  return {
    availableYears: [2026, 2025],
    summary: {
      year: 2026,
      from: "2026-01-01",
      to: "2026-10-19",
      isIncompleteYear: true,
      totalCents: empty ? 0 : 6248000,
      previousYearTotalCents: empty ? 0 : 6563000,
      yearOverYear: empty
        ? {
            currentCents: 0,
            baselineCents: 0,
            deltaCents: 0,
            changePercent: null,
            displayPercent: "—",
          }
        : {
            currentCents: 6248000,
            baselineCents: 6563000,
            deltaCents: -315000,
            changePercent: -4.8,
            displayPercent: "-4.8%",
          },
      purchaseTotalCents: empty ? 0 : 4519000,
      purchaseCount: empty ? 0 : 116,
      subscriptionTotalCents: empty ? 0 : 1729000,
      subscriptionPaidTotalCents: empty ? 0 : 1586000,
      subscriptionTotals: empty
        ? { paid: 0, pending: 0, estimated: 0 }
        : { paid: 1586000, pending: 100000, estimated: 43000 },
      monthlyTrend: Array.from({ length: 12 }, (_, idx) => {
        const m = String(idx + 1).padStart(2, "0");
        const isPeak = idx === 9;
        return {
          month: `2026-${m}`,
          label: `26/${m}`,
          purchaseCents: empty ? 0 : isPeak ? 491800 : 350000,
          subscriptionCents: empty ? 0 : isPeak ? 192450 : 120000,
          totalCents: empty ? 0 : isPeak ? 684250 : 470000,
        };
      }),
      categoryRanking: empty
        ? []
        : [
            {
              rank: 1,
              categoryId: 1,
              categoryName: "数码",
              color: "#3b82f6",
              purchaseCents: 2200000,
              subscriptionCents: 0,
              totalCents: 2200000,
              percentage: 35.2,
            },
          ],
      providerRanking: empty
        ? []
        : [
            {
              rank: 1,
              provider: "京东自营",
              purchaseCents: 1850000,
              subscriptionCents: 0,
              totalCents: 1850000,
              percentage: 29.6,
            },
          ],
      topPurchases: empty
        ? []
        : [
            {
              id: 101,
              name: "MacBook Pro 14",
              amountCents: 1499900,
              purchaseDate: "2026-06-18",
              categoryId: 1,
              categoryName: "数码",
              categoryColor: "#3b82f6",
              provider: "Apple",
              channel: "官网/App",
            },
          ],
    },
  };
}

describe("AnnualClient", () => {
  it("finds peak month, formats short month labels, and builds drilldown href", () => {
    const payload = makeAnnualPayload(false);
    const peak = findAnnualPeakMonth(payload.summary.monthlyTrend);
    expect(peak?.month).toBe("2026-10");
    expect(peak?.totalCents).toBe(684250);

    expect(findAnnualPeakMonth(makeAnnualPayload(true).summary.monthlyTrend)).toBeNull();
    expect(formatAnnualMonthLabel("2026-01")).toBe("1月");
    expect(formatAnnualMonthLabel("2026-10")).toBe("10月");
    expect(buildAnnualMonthDrilldownHref("2026-10")).toBe("/purchases?month=2026-10");
  });

  it("maps expense YoY delta to expense-oriented semantic tones", () => {
    expect(
      getAnnualYoyTone({
        currentCents: 200,
        baselineCents: 100,
        deltaCents: 100,
        changePercent: 100,
        displayPercent: "+100%",
      }),
    ).toBe("danger");

    expect(
      getAnnualYoyTone({
        currentCents: 80,
        baselineCents: 100,
        deltaCents: -20,
        changePercent: -20,
        displayPercent: "-20%",
      }),
    ).toBe("positive");

    expect(
      getAnnualYoyTone({
        currentCents: 100,
        baselineCents: 0,
        deltaCents: 100,
        changePercent: null,
        displayPercent: "—",
      }),
    ).toBe("neutral");
  });

  it("renders LedgerPulse borderless KPI strip, 12-month peak chart, dual rankings, and top 10 ledger", () => {
    const html = renderToStaticMarkup(
      React.createElement(AnnualClient, { initialData: makeAnnualPayload(false) }),
    );

    expect(html).toContain("2026 年度汇总");
    expect(html).toContain("未完整年份");
    expect(html).toContain("全年总支出");
    expect(html).toContain("¥62,480.00");
    expect(html).toContain("-4.8% 同比");
    expect(html).toContain("全年购物支出");
    expect(html).toContain("订阅全年实付");
    expect(html).toContain("月均支出（按 12 个月）");
    expect(html).toContain("12 个月支出分布");
    expect(html).toContain("年度峰值");
    expect(html).toContain("10月");
    expect(html).toContain("总支出");
    expect(html).toContain("购物+订阅");
    expect(html).toContain("年度分类支出排名");
    expect(html).toContain("服务商支出 Top 20");
    expect(html).toContain("京东自营");
    expect(html).toContain("年度最贵 10 笔购物");
    expect(html).toContain("MacBook Pro 14");
    expect(html).toContain("table-fixed");
    expect(html).toContain(">服务商</th>");
    expect(html).toContain(">渠道</th>");
    expect(html).not.toContain("服务商 / 渠道");
    expect(html).not.toMatch(/text-\[1[01](?:\.\d+)?px\]/);
    expect(html).toContain("flex-1 min-h-0 lg:overflow-y-auto");
  });

  it("renders clean empty state when the year has no records", () => {
    const html = renderToStaticMarkup(
      React.createElement(AnnualClient, { initialData: makeAnnualPayload(true) }),
    );
    expect(html).toContain("2026 年暂无支出记录");
    expect(html).toContain("记一笔购物");
    expect(html).toContain("本年暂无分类消费记录");
    expect(html).toContain("本年暂无购物记录");
  });
});
