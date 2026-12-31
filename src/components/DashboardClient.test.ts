import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildCategoryPurchasesHref,
  buildProviderPurchasesHref,
  computeBudgetHealthSegments,
  findPeakTrendBucket,
  formatDueSoonItemSummary,
  getExpenseComparisonTone,
} from "@/lib/dashboard-view";
import type { DashboardPayload, SubscriptionItem } from "@/lib/queries";
import { DashboardClient } from "./DashboardClient";

function makeSubscription(overrides: Partial<SubscriptionItem> = {}): SubscriptionItem {
  return {
    id: 1,
    name: "ChatGPT Plus",
    amountCents: 14500,
    currency: "USD",
    originalAmountCents: 2000,
    provider: "OpenAI",
    paymentMethod: "招行信用卡",
    categoryId: 2,
    categoryName: "AI 服务",
    categoryColor: "#0f766e",
    billingCycle: "monthly",
    startDate: "2026-01-01",
    nextBillingDate: "2026-10-21",
    autoRenew: true,
    trialEndDate: null,
    status: "active",
    note: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    monthlyEquivalentCents: 14500,
    daysUntilNextBilling: 2,
    dueSoon: true,
    reminderKind: "billing",
    upcomingTrial: false,
    inTrial: false,
    expired: false,
    ...overrides,
  };
}

function makeDashboardPayload(overrides?: {
  budget?: DashboardPayload["summary"]["budget"];
  empty?: boolean;
  dueSoon?: SubscriptionItem[];
}): DashboardPayload {
  const empty = overrides?.empty ?? false;
  return {
    hasAnyRecords: !empty,
    activeMonthlyTotalCents: empty ? 0 : 62800,
    availableMonths: ["2026-10", "2026-09"],
    dueSoonSubscriptions: overrides?.dueSoon ?? (empty ? [] : [makeSubscription()]),
    summary: {
      month: "2026-10",
      range: {
        preset: "this_month",
        from: "2026-10-01",
        to: "2026-10-31",
        label: "2026 年 10 月",
        granularity: "day",
        singleMonth: "2026-10",
        isIncompleteMonth: true,
        momRange: { from: "2026-09-01", to: "2026-09-30" },
        yoyRange: { from: "2025-10-01", to: "2025-10-31" },
      },
      isIncompleteMonth: true,
      purchaseTotalCents: empty ? 0 : 491800,
      purchaseCount: empty ? 0 : 10,
      subscriptionTotalCents: empty ? 0 : 192450,
      subscriptionTotals: empty
        ? { paid: 0, pending: 0, estimated: 0 }
        : { paid: 121000, pending: 28500, estimated: 42950 },
      dueSubscriptionCount: empty ? 0 : 4,
      totalCents: empty ? 0 : 684250,
      previousMonthTotalCents: empty ? 0 : 631200,
      budget:
        overrides && "budget" in overrides
          ? overrides.budget ?? null
          : {
              budgetCents: 800000,
              source: "default",
              remainingDays: 12,
              paid: {
                budgetCents: 800000,
                usedCents: 612800,
                remainingCents: 187200,
                usagePercent: 76.6,
                dailyAvailableCents: 15600,
                alertLevel: "normal",
              },
              withEstimated: {
                budgetCents: 800000,
                usedCents: 684250,
                remainingCents: 115750,
                usagePercent: 85.5,
                dailyAvailableCents: 9645,
                alertLevel: "warning",
              },
            },
      comparisons: {
        total: {
          mom: {
            currentCents: empty ? 0 : 684250,
            baselineCents: empty ? 0 : 631200,
            deltaCents: empty ? 0 : 53050,
            changePercent: empty ? null : 8.4,
            displayPercent: empty ? "—" : "+8.4%",
          },
          yoy: {
            currentCents: empty ? 0 : 684250,
            baselineCents: empty ? 0 : 706800,
            deltaCents: empty ? 0 : -22550,
            changePercent: empty ? null : -3.2,
            displayPercent: empty ? "—" : "-3.2%",
          },
        },
        purchase: {
          mom: {
            currentCents: empty ? 0 : 491800,
            baselineCents: empty ? 0 : 442200,
            deltaCents: empty ? 0 : 49600,
            changePercent: empty ? null : 11.2,
            displayPercent: empty ? "—" : "+11.2%",
          },
          yoy: {
            currentCents: empty ? 0 : 491800,
            baselineCents: empty ? 0 : 500000,
            deltaCents: empty ? 0 : -8200,
            changePercent: empty ? null : -1.6,
            displayPercent: empty ? "—" : "-1.6%",
          },
        },
        subscription: {
          mom: {
            currentCents: empty ? 0 : 192450,
            baselineCents: empty ? 0 : 189000,
            deltaCents: empty ? 0 : 3450,
            changePercent: empty ? null : 1.8,
            displayPercent: empty ? "—" : "+1.8%",
          },
          yoy: {
            currentCents: empty ? 0 : 192450,
            baselineCents: empty ? 0 : 206800,
            deltaCents: empty ? 0 : -14350,
            changePercent: empty ? null : -6.9,
            displayPercent: empty ? "—" : "-6.9%",
          },
        },
      },
      providerBreakdown: empty
        ? []
        : [
            { provider: "京东自营", totalCents: 262800 },
            { provider: "OpenAI", totalCents: 14500 },
          ],
      categoryBreakdown: empty
        ? []
        : [
            {
              categoryId: 1,
              categoryName: "数码",
              color: "#3b82f6",
              purchaseCents: 262800,
              subscriptionCents: 0,
              subscriptionPaidCents: 0,
              subscriptionPendingCents: 0,
              subscriptionEstimatedCents: 0,
              totalCents: 262800,
              percentage: 38.4,
              comparison: {
                mom: {
                  currentCents: 262800,
                  baselineCents: 185000,
                  deltaCents: 77800,
                  changePercent: 42.1,
                  displayPercent: "+42.1%",
                },
                yoy: {
                  currentCents: 262800,
                  baselineCents: 233600,
                  deltaCents: 29200,
                  changePercent: 12.5,
                  displayPercent: "+12.5%",
                },
              },
              budget: {
                budgetCents: 300000,
                source: "default",
                remainingDays: 12,
                paid: {
                  budgetCents: 300000,
                  usedCents: 262800,
                  remainingCents: 37200,
                  usagePercent: 87.6,
                  dailyAvailableCents: 3100,
                  alertLevel: "warning",
                },
                withEstimated: {
                  budgetCents: 300000,
                  usedCents: 262800,
                  remainingCents: 37200,
                  usagePercent: 87.6,
                  dailyAvailableCents: 3100,
                  alertLevel: "warning",
                },
              },
            },
          ],
      typeBreakdown: empty
        ? {
            purchaseCents: 0,
            subscriptionCents: 0,
            purchasePercentage: 0,
            subscriptionPercentage: 0,
          }
        : {
            purchaseCents: 491800,
            subscriptionCents: 192450,
            purchasePercentage: 71.9,
            subscriptionPercentage: 28.1,
          },
      trend: empty
        ? []
        : [
            {
              key: "2026-10-01",
              label: "10-01",
              purchaseCents: 120000,
              subscriptionCents: 6800,
              totalCents: 126800,
            },
            {
              key: "2026-10-15",
              label: "10-15",
              purchaseCents: 371800,
              subscriptionCents: 185650,
              totalCents: 557450,
            },
          ],
      trendGranularity: "day",
      monthlyTrend: [],
    },
  };
}

describe("dashboard view helpers", () => {
  it("computes budget health segments for paid, estimated, overspent, and unconfigured states", () => {
    const estimated = computeBudgetHealthSegments({
      budgetCents: 100000,
      purchaseCents: 50000,
      subPaidCents: 20000,
      subPendingAndEstimatedCents: 10000,
      basis: "estimated",
    });
    expect(estimated.overspent).toBe(false);
    expect(estimated.purchaseSharePct).toBe(50);
    expect(estimated.subPaidSharePct).toBe(20);
    expect(estimated.subEstimatedSharePct).toBe(10);
    expect(estimated.subEstimatedWidthPct).toBe(10);

    const paidOnly = computeBudgetHealthSegments({
      budgetCents: 100000,
      purchaseCents: 50000,
      subPaidCents: 20000,
      subPendingAndEstimatedCents: 10000,
      basis: "paid",
    });
    expect(paidOnly.subEstimatedWidthPct).toBe(0);
    expect(paidOnly.purchaseWidthPct).toBe(50);

    const overspent = computeBudgetHealthSegments({
      budgetCents: 100000,
      purchaseCents: 90000,
      subPaidCents: 30000,
      subPendingAndEstimatedCents: 30000,
      basis: "estimated",
    });
    expect(overspent.overspent).toBe(true);
    expect(
      overspent.purchaseWidthPct + overspent.subPaidWidthPct + overspent.subEstimatedWidthPct,
    ).toBeCloseTo(100, 5);

    const noBudget = computeBudgetHealthSegments({
      budgetCents: null,
      purchaseCents: 60000,
      subPaidCents: 30000,
      subPendingAndEstimatedCents: 10000,
      basis: "estimated",
    });
    expect(noBudget.overspent).toBe(false);
    expect(noBudget.purchaseSharePct).toBe(60);
    expect(noBudget.subPaidSharePct).toBe(30);
    expect(noBudget.subEstimatedSharePct).toBe(10);
  });

  it("finds peak trend bucket and maps expense comparison tones", () => {
    expect(
      findPeakTrendBucket([
        { key: "1", label: "10-01", purchaseCents: 0, subscriptionCents: 0, totalCents: 0 },
      ]),
    ).toBeNull();

    const peak = findPeakTrendBucket([
      { key: "1", label: "10-01", purchaseCents: 100, subscriptionCents: 0, totalCents: 100 },
      { key: "2", label: "10-02", purchaseCents: 500, subscriptionCents: 200, totalCents: 700 },
    ]);
    expect(peak?.index).toBe(1);
    expect(peak?.point.label).toBe("10-02");

    expect(
      getExpenseComparisonTone({
        currentCents: 200,
        baselineCents: 100,
        deltaCents: 100,
        changePercent: 100,
        displayPercent: "+100.0%",
      }),
    ).toBe("danger");
    expect(
      getExpenseComparisonTone({
        currentCents: 50,
        baselineCents: 100,
        deltaCents: -50,
        changePercent: -50,
        displayPercent: "-50.0%",
      }),
    ).toBe("positive");
    expect(
      getExpenseComparisonTone({
        currentCents: 0,
        baselineCents: 0,
        deltaCents: 0,
        changePercent: null,
        displayPercent: "—",
      }),
    ).toBe("neutral");
  });

  it("formats due-soon summaries and drilldown purchase links", () => {
    expect(formatDueSoonItemSummary(makeSubscription({ daysUntilNextBilling: 0 }))).toContain(
      "今日扣费",
    );
    expect(
      formatDueSoonItemSummary(
        makeSubscription({ reminderKind: "trial", trialEndDate: "2026-10-25" }),
      ),
    ).toContain("试用即将结束 · 2026-10-25");
    expect(
      formatDueSoonItemSummary(
        makeSubscription({ reminderKind: "expiry", nextBillingDate: "2026-10-26" }),
      ),
    ).toContain("到期不续 · 2026-10-26");

    expect(
      buildCategoryPurchasesHref(3, {
        singleMonth: "2026-10",
        from: "2026-10-01",
        to: "2026-10-31",
      }),
    ).toBe("/purchases?categoryId=3&month=2026-10");
    expect(
      buildProviderPurchasesHref("OpenAI", {
        singleMonth: null,
        from: "2026-01-01",
        to: "2026-12-31",
      }),
    ).toBe("/purchases?provider=OpenAI&startDate=2026-01-01&endDate=2026-12-31");
  });
});

describe("DashboardClient SSR rendering", () => {
  it("renders LedgerPulse KPI strip, reminder bar, dual analytics panels, and tabbed ledger", () => {
    const html = renderToStaticMarkup(
      React.createElement(DashboardClient, {
        initialData: makeDashboardPayload(),
      }),
    );

    expect(html).toContain("支出总览");
    expect(html).toContain("未完整月份");
    expect(html).toContain("近12月");
    expect(html).toContain("自定义");
    expect(html).toContain("7 天内有 1 项订阅提醒");
    expect(html).toContain('href="/subscriptions?status=dueSoon"');
    expect(html).toContain("¥6,842.50");
    expect(html).toContain("+8.4% 环比");
    expect(html).toContain("本月预算剩余（含预计）");
    expect(html).toContain("¥1,157.50");
    expect(html).toContain("每日支出趋势");
    expect(html).toContain("峰值 10-15");
    expect(html).toContain("月度预算健康度");
    expect(html).toContain("沿用默认");
    expect(html).toContain("调整预算 →");
    expect(html).toContain("分类占比与预算");
    expect(html).toContain("服务商 Top 10");
    expect(html).toContain("购订构成对比");
    expect(html).toContain("数码");
    expect(html).toContain("/purchases?categoryId=1&amp;month=2026-10");
    expect(html).toContain("flex-1 min-h-0 flex flex-col");
    expect(html).toContain("sticky top-0");
    expect(html).toContain("table-fixed");
    expect(html).not.toMatch(/text-\[1[01](?:\.\d+)?px\]/);
  });

  it("falls back cleanly when no budget is configured", () => {
    const html = renderToStaticMarkup(
      React.createElement(DashboardClient, {
        initialData: makeDashboardPayload({ budget: null }),
      }),
    );

    expect(html).toContain("在用订阅月均折算");
    expect(html).toContain("未配置总预算");
    expect(html).toContain("设置预算 →");
  });

  it("highlights overspent budget state clearly", () => {
    const html = renderToStaticMarkup(
      React.createElement(DashboardClient, {
        initialData: makeDashboardPayload({
          budget: {
            budgetCents: 500000,
            source: "override",
            remainingDays: 10,
            paid: {
              budgetCents: 500000,
              usedCents: 612800,
              remainingCents: -112800,
              usagePercent: 122.6,
              dailyAvailableCents: 0,
              alertLevel: "exceeded",
            },
            withEstimated: {
              budgetCents: 500000,
              usedCents: 684250,
              remainingCents: -184250,
              usagePercent: 136.9,
              dailyAvailableCents: 0,
              alertLevel: "exceeded",
            },
          },
        }),
      }),
    );

    expect(html).toContain("本月预算超支（含预计）");
    expect(html).toContain("预算超支 ¥1,842.50");
    expect(html).toContain("单月覆盖");
  });

  it("renders onboarding empty state when dashboard has no records", () => {
    const html = renderToStaticMarkup(
      React.createElement(DashboardClient, {
        initialData: makeDashboardPayload({ empty: true, budget: null, dueSoon: [] }),
      }),
    );

    expect(html).toContain("还没有记账数据");
    expect(html).toContain("记第一笔");
    expect(html).toContain("新增订阅");
  });
});
