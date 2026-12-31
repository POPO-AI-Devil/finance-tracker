import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CategoryWithUsage, SubscriptionItem } from "@/lib/queries";
import { EMPTY_SUBSCRIPTION_FILTERS } from "@/lib/subscription-filters";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

import {
  getSubscriptionReminderBadge,
  getSubscriptionStatusPillClass,
  SubscriptionDetailDrawer,
} from "./SubscriptionDetailDrawer";
import { SubscriptionFiltersBar } from "./SubscriptionFiltersBar";
import { SubscriptionFormModal } from "./SubscriptionFormModal";
import { getSubscriptionInitials, SubscriptionsClient } from "./SubscriptionsClient";

const SAMPLE_CATEGORIES: CategoryWithUsage[] = [
  {
    id: 1,
    name: "AI 服务",
    color: "#10b981",
    isPreset: true,
    isProtected: false,
    sortOrder: 1,
    purchaseCount: 2,
    subscriptionCount: 2,
  },
];

const DUE_SOON_SUB: SubscriptionItem = {
  id: 10,
  name: "ChatGPT Plus",
  provider: "OpenAI",
  paymentMethod: "信用卡",
  currency: "USD",
  originalAmountCents: 2000,
  amountCents: 14500,
  autoRenew: true,
  trialEndDate: null,
  billingCycle: "monthly",
  intervalMonths: 1,
  startDate: "2026-01-21",
  nextBillingDate: "2026-10-21",
  status: "active",
  categoryId: 1,
  categoryName: "AI 服务",
  categoryColor: "#10b981",
  note: "团队研发辅助",
  createdAt: "2026-01-21T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  monthlyEquivalentCents: 14500,
  daysUntilNextBilling: 2,
  dueSoon: true,
  reminderKind: "billing",
  upcomingTrial: false,
  inTrial: false,
  expired: false,
};

describe("Subscriptions UI components", () => {
  it("computes initials, reminder badges, and status pill classes accurately", () => {
    expect(getSubscriptionInitials("ChatGPT Plus", "OpenAI")).toBe("OP");
    expect(getSubscriptionInitials("阿里云服务器", "阿里云")).toBe("阿");
    expect(getSubscriptionInitials("", "")).toBe("?");

    expect(
      getSubscriptionReminderBadge({
        dueSoon: true,
        reminderKind: "billing",
        daysUntilNextBilling: 2,
        inTrial: false,
        trialEndDate: null,
      }),
    ).toEqual({ text: "2天后扣费", tone: "warning" });

    expect(
      getSubscriptionReminderBadge({
        dueSoon: true,
        reminderKind: "trial",
        daysUntilNextBilling: 3,
        inTrial: true,
        trialEndDate: "2026-10-24",
      }),
    ).toEqual({ text: "试用即将结束", tone: "warning" });

    expect(
      getSubscriptionReminderBadge({
        dueSoon: true,
        reminderKind: "expiry",
        daysUntilNextBilling: 1,
        inTrial: false,
        trialEndDate: null,
      }),
    ).toEqual({ text: "到期不续", tone: "warning" });

    expect(
      getSubscriptionStatusPillClass({ status: "active", expired: false, inTrial: false }),
    ).toContain("--lp-positive-bg");
    expect(
      getSubscriptionStatusPillClass({ status: "active", expired: true, inTrial: false }),
    ).toContain("--lp-danger-bg");
    expect(
      getSubscriptionStatusPillClass({ status: "cancelled", expired: false, inTrial: false }),
    ).toContain("--lp-neutral-bg");
  });

  it("renders single-row SubscriptionFiltersBar with segmented status pills and quick search hook", () => {
    const html = renderToStaticMarkup(
      React.createElement(SubscriptionFiltersBar, {
        filters: EMPTY_SUBSCRIPTION_FILTERS,
        categories: SAMPLE_CATEGORIES,
        providers: ["OpenAI", "Apple"],
        counts: { all: 7, active: 5, dueSoon: 2, expired: 1, cancelled: 1 },
        hasFilters: false,
        searchInputRef: { current: null },
        onImmediateChange: () => {},
        onDebouncedSearchChange: () => {},
        onReset: () => {},
      }),
    );

    expect(html).toContain('data-quick-search="true"');
    expect(html).toContain('placeholder="搜索订阅名称..."');
    expect(html).not.toContain("按 / 聚焦");
    expect(html).toContain("全部");
    expect(html).toContain("在用");
    expect(html).toContain("7天提醒");
    expect(html).toContain("已过期");
    expect(html).toContain("已取消");
    expect(html).toContain('id="sub-filter-category"');
    expect(html).toContain('id="sub-filter-provider"');
  });

  it("renders SubscriptionDetailDrawer at 460px with summary block, metadata, ChargeHistory, and footer actions", () => {
    const html = renderToStaticMarkup(
      React.createElement(SubscriptionDetailDrawer, {
        subscription: DUE_SOON_SUB,
        onClose: () => {},
        onEdit: () => {},
        onToggleStatus: () => {},
        onDelete: () => {},
        onChargeChanged: () => {},
        closeDisabled: true,
        portal: false,
      }),
    );

    expect(html).toContain("width:460px");
    expect(html).toContain("ChatGPT Plus");
    expect(html).toContain("OpenAI · 信用卡");
    expect(html).toContain("¥145.00");
    expect(html).toContain("原币 USD 20.00");
    expect(html).toContain("2天后扣费");
    expect(html).toContain("扣款历史与逐笔核销");
    expect(html).toContain("编辑订阅");
    expect(html).toContain("停用");
    expect(html).toContain("删除");
  });

  it("renders SubscriptionFormModal at 440px with 5 billing cycles and custom interval input", () => {
    const html = renderToStaticMarkup(
      React.createElement(SubscriptionFormModal, {
        open: true,
        editingId: null,
        form: {
          name: "测试订阅",
          provider: "OpenAI",
          paymentMethod: "信用卡",
          currency: "USD",
          originalAmount: "20.00",
          amountYuan: "145.00",
          autoRenew: true,
          trialEndDate: "",
          billingCycle: "custom",
          intervalMonths: 3,
          startDate: "2026-10-01",
          nextBillingDate: "2027-01-01",
          status: "active",
          categoryId: 1,
          note: "",
        },
        setForm: () => {},
        categories: SAMPLE_CATEGORIES,
        providers: ["OpenAI"],
        formError: null,
        submitting: false,
        nameInputRef: { current: null },
        errorRef: { current: null },
        onCycleOrStartChange: () => {},
        onRecalcNextBillingDate: () => {},
        onManualNextDateChange: () => {},
        onClose: () => {},
        onSubmit: () => {},
        portal: false,
      }),
    );

    expect(html).toContain("width:440px");
    expect(html).toContain("新增周期订阅");
    expect(html).toContain("周付");
    expect(html).toContain("季付");
    expect(html).toContain("月付（每月）");
    expect(html).toContain("年付（每年）");
    expect(html).toContain("每 N 个月");
    expect(html).toContain('id="sub-interval-months"');
    expect(html).toContain("自动推算");
    expect(html).toContain("自动续费");
    expect(html).toContain("试用截止日");
  });

  it("renders SubscriptionsClient with borderless 3-col KPI strip, 3px amber edge bar, and no purple gradient or colspan=8 row", () => {
    const html = renderToStaticMarkup(
      React.createElement(SubscriptionsClient, {
        initialSubscriptions: [DUE_SOON_SUB],
        initialActiveMonthlyTotalCents: 14500,
        initialActiveCount: 1,
        initialDueSoonCount: 1,
        initialExpiredCount: 0,
        initialCancelledCount: 0,
        initialCounts: { all: 1, active: 1, dueSoon: 1, expired: 0, cancelled: 0 },
        initialProviders: ["OpenAI"],
        categories: SAMPLE_CATEGORIES,
        initialFilters: EMPTY_SUBSCRIPTION_FILTERS,
      }),
    );

    expect(html).toContain("在用月均折算");
    expect(html).toContain("订阅状态分布");
    expect(html).toContain("7 天内提醒");
    expect(html).toContain("shadow-[inset_3px_0_0_var(--lp-warning-fg)]");
    expect(html).toContain("2天后扣费");
    expect(html).toContain("核销/详情");
    expect(html).toContain('data-ledger-card="subscriptions"');
    expect(html).toContain("flex-1 min-h-0 flex flex-col");
    expect(html).toContain("table-fixed");
    expect(html).toContain("<colgroup>");
    expect(html).not.toContain(">订阅服务</th>");

    const headerOrder = [
      "订阅名称",
      "服务商",
      "分类",
      "支付方式",
      "计费周期",
      "下次提醒日期",
      "状态",
      "周期金额",
      "操作",
    ];
    let prevIdx = -1;
    for (const label of headerOrder) {
      const idx = html.indexOf(`>${label}</th>`);
      expect(idx).toBeGreaterThan(prevIdx);
      prevIdx = idx;
    }

    expect(html).toContain("flex-nowrap");
    expect(html).toContain("truncate");
    expect(html).toContain(">信用卡</td>");
    expect(html).toContain("月付");
    expect(html).not.toMatch(/text-\[1[01](?:\.\d+)?px\]/);
    expect(html).not.toContain("from-indigo-600");
    expect(html).not.toContain("bg-amber-50/85");
    expect(html).not.toContain('colSpan="8"');
    expect(html).not.toContain("查看扣款历史");
  });
});
