"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { AlertTriangle, ArrowRight, Plus, Wallet } from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from "recharts";
import type { BudgetAlertLevel, BudgetDualStatus } from "@/lib/budgets";
import {
  buildCategoryPurchasesHref,
  buildProviderPurchasesHref,
  computeBudgetHealthSegments,
  findPeakTrendBucket,
  formatDueSoonItemSummary,
  getActiveBudgetMetric,
  getBudgetAlertTone,
  getExpenseComparisonTone,
  roundOneDecimal,
  type BudgetBasis,
  type DashboardInsightTab,
  type TrendChartMode,
} from "@/lib/dashboard-view";
import { formatCentsToYuan, isDashboardEmpty } from "@/lib/finance";
import type { DashboardPayload } from "@/lib/queries";
import type { ComparisonMetric, DashboardPreset } from "@/lib/stats";
import { CategoryBadge } from "./CategoryBadge";
import { useTheme } from "./ThemeProvider";

const PRESET_OPTIONS: ReadonlyArray<{
  id: Exclude<DashboardPreset, "custom">;
  label: string;
}> = [
  { id: "this_month", label: "本月" },
  { id: "last_month", label: "上月" },
  { id: "this_year", label: "今年" },
  { id: "last_year", label: "去年" },
  { id: "last_12_months", label: "近12月" },
];

const BUDGET_SOURCE_LABELS: Record<BudgetDualStatus["source"], string> = {
  default: "沿用默认",
  override: "单月覆盖",
  mixed: "默认+覆盖",
};

interface TrendDatum {
  key: string;
  label: string;
  purchaseCents: number;
  subscriptionCents: number;
  totalCents: number;
  purchaseYuan: number;
  subscriptionYuan: number;
  totalYuan: number;
}

function useIsClient(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function toneTextClass(tone: "danger" | "positive" | "warning" | "neutral"): string {
  switch (tone) {
    case "danger":
      return "text-[var(--lp-danger-fg)]";
    case "positive":
      return "text-[var(--lp-positive-fg)]";
    case "warning":
      return "text-[var(--lp-warning-fg)]";
    default:
      return "text-[var(--lp-ink-secondary)]";
  }
}

function budgetBarFillColor(level: BudgetAlertLevel): string {
  if (level === "exceeded") return "var(--lp-danger-fg)";
  if (level === "warning") return "var(--lp-warning-fg)";
  return "var(--lp-ink-primary)";
}

function ComparisonSpan({
  metric,
  suffix,
  className = "",
}: {
  metric: ComparisonMetric;
  suffix?: string;
  className?: string;
}) {
  const tone = getExpenseComparisonTone(metric);
  return (
    <span className={`lp-tabular ${toneTextClass(tone)} ${className}`.trim()}>
      {metric.displayPercent}
      {suffix ? ` ${suffix}` : ""}
    </span>
  );
}

function TrendTooltipContent({
  active,
  payload,
  granularity,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: TrendDatum }>;
  granularity: "day" | "month";
}) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) {
    return null;
  }

  return (
    <div className="lp-glass-overlay rounded-[12px] px-3 py-2.5 text-xs lp-tabular space-y-1.5 min-w-[156px]">
      <div className="font-semibold text-[var(--lp-ink-primary)]">
        {granularity === "day" ? "日期" : "月份"} · {datum.label}
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-[var(--lp-ink-secondary)]">总支出</span>
        <span className="font-semibold text-[var(--lp-ink-primary)]">
          {formatCentsToYuan(datum.totalCents)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-[var(--lp-ink-secondary)]">
          <span
            className="w-2 h-2 rounded-[2px] bg-[var(--lp-ink-primary)]"
            aria-hidden="true"
          />
          购物
        </span>
        <span className="text-[var(--lp-ink-primary)]">
          {formatCentsToYuan(datum.purchaseCents)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-[var(--lp-ink-secondary)]">
          <span
            className="w-2 h-2 rounded-[2px] bg-[var(--lp-sub-accent)]"
            aria-hidden="true"
          />
          订阅
        </span>
        <span className="text-[var(--lp-ink-primary)]">
          {formatCentsToYuan(datum.subscriptionCents)}
        </span>
      </div>
    </div>
  );
}

export function DashboardClient({
  initialData,
}: {
  initialData: DashboardPayload;
}) {
  const isClient = useIsClient();
  const { themeOption } = useTheme();
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [activePreset, setActivePreset] = useState<DashboardPreset>(
    initialData.summary.range.preset,
  );
  const [customOpen, setCustomOpen] = useState(
    initialData.summary.range.preset === "custom",
  );
  const [customFrom, setCustomFrom] = useState(initialData.summary.range.from);
  const [customTo, setCustomTo] = useState(initialData.summary.range.to);
  const [chartMode, setChartMode] = useState<TrendChartMode>("total");
  const [budgetBasis, setBudgetBasis] = useState<BudgetBasis>("estimated");
  const [insightTab, setInsightTab] = useState<DashboardInsightTab>("categories");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function fetchRange(url: string, nextPreset: DashboardPreset) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(url, { cache: "no-store" });
      const payload = (await res.json()) as DashboardPayload & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "加载看板数据失败");
      }
      setData(payload);
      setActivePreset(nextPreset);
      setCustomFrom(payload.summary.range.from);
      setCustomTo(payload.summary.range.to);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载看板数据失败");
    } finally {
      setLoading(false);
    }
  }

  function handleSelectPreset(preset: Exclude<DashboardPreset, "custom">) {
    setCustomOpen(false);
    void fetchRange(`/api/dashboard?preset=${encodeURIComponent(preset)}`, preset);
  }

  function handleApplyCustom(e: React.FormEvent) {
    e.preventDefault();
    if (!customFrom || !customTo) {
      setError("请选择完整的开始和结束日期");
      return;
    }
    if (customFrom > customTo) {
      setError("开始日期不能晚于结束日期");
      return;
    }
    void fetchRange(
      `/api/dashboard?preset=custom&from=${encodeURIComponent(customFrom)}&to=${encodeURIComponent(customTo)}`,
      "custom",
    );
  }

  const { summary, dueSoonSubscriptions, activeMonthlyTotalCents } = data;
  const hasAnyTrendData = summary.trend.some((p) => p.totalCents > 0);
  const dashboardEmpty = isDashboardEmpty({
    hasAnyRecords: data.hasAnyRecords,
    totalCents: summary.totalCents,
    previousMonthTotalCents: summary.previousMonthTotalCents,
    activeMonthlyTotalCents,
    dueSoonCount: dueSoonSubscriptions.length,
    monthlyTrend: summary.monthlyTrend,
  });

  const trendChartData: TrendDatum[] = summary.trend.map((point) => ({
    ...point,
    purchaseYuan: Number((point.purchaseCents / 100).toFixed(2)),
    subscriptionYuan: Number((point.subscriptionCents / 100).toFixed(2)),
    totalYuan: Number((point.totalCents / 100).toFixed(2)),
  }));
  const peakBucket = findPeakTrendBucket(summary.trend);

  const subPendingAndEstimatedCents =
    summary.subscriptionTotals.pending + summary.subscriptionTotals.estimated;
  const activeBudgetMetric = summary.budget
    ? getActiveBudgetMetric(summary.budget, budgetBasis)
    : null;
  const budgetSegments = computeBudgetHealthSegments({
    budgetCents: summary.budget?.budgetCents ?? null,
    purchaseCents: summary.purchaseTotalCents,
    subPaidCents: summary.subscriptionTotals.paid,
    subPendingAndEstimatedCents,
    basis: summary.budget ? budgetBasis : "estimated",
  });

  const dueSoonSummaryText = dueSoonSubscriptions
    .map(formatDueSoonItemSummary)
    .join("、");

  const exceededCategoriesCount = summary.categoryBreakdown.filter((item) => {
    if (!item.budget) return false;
    return getActiveBudgetMetric(item.budget, budgetBasis).alertLevel === "exceeded";
  }).length;

  const topProviderMaxCents = summary.providerBreakdown[0]?.totalCents ?? 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* 1. Top Time Control Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 pb-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 min-w-0">
          <h1 className="text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-[var(--lp-ink-primary)] m-0">
            支出总览
          </h1>
          <span className="text-[13px] text-[var(--lp-ink-secondary)] lp-tabular">
            {summary.range.label}（{summary.range.from} 至 {summary.range.to}）
          </span>
          {summary.isIncompleteMonth && (
            <span
              title="当前所选区间包含尚未结束的当期月份"
              className="inline-flex items-center h-[22px] px-2.5 rounded-full text-xs font-medium bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)] whitespace-nowrap"
            >
              未完整月份
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          <div
            role="group"
            aria-label="统计时间区间"
            className="inline-flex items-center gap-[2px] bg-[var(--lp-surface)] border border-[var(--lp-glass-border)] p-[3px] rounded-[var(--lp-radius-md)] flex-wrap shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
          >
            {PRESET_OPTIONS.map((opt) => {
              const active = !customOpen && activePreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={loading}
                  aria-pressed={active}
                  onClick={() => handleSelectPreset(opt.id)}
                  className={`h-7 px-2.5 rounded-[7px] text-[12.5px] whitespace-nowrap transition-colors duration-150 disabled:opacity-50 cursor-pointer ${
                    active
                      ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                      : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={loading}
              aria-pressed={customOpen || activePreset === "custom"}
              onClick={() => setCustomOpen((prev) => !prev)}
              className={`h-7 px-2.5 rounded-[7px] text-[12.5px] whitespace-nowrap transition-colors duration-150 disabled:opacity-50 cursor-pointer ${
                customOpen || activePreset === "custom"
                  ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                  : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
              }`}
            >
              自定义
            </button>
          </div>

          {!dashboardEmpty && (
            <Link
              href="/purchases?new=1"
              className="h-[34px] px-3.5 rounded-[var(--lp-radius-sm)] lp-btn-primary text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.4]" aria-hidden="true" />
              <span>记一笔</span>
            </Link>
          )}
        </div>
      </div>

      {/* Compact Custom Date Range Bar */}
      {customOpen && (
        <form
          onSubmit={handleApplyCustom}
          className="lp-glass-card shrink-0 mb-2.5 px-3.5 py-2 rounded-[var(--lp-radius-md)] flex flex-wrap items-center justify-between gap-2.5 text-xs"
        >
          <span className="font-medium text-[var(--lp-ink-secondary)]">
            自定义起止日期
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="开始日期"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-[30px] px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-xs text-[var(--lp-ink-primary)] lp-tabular"
            />
            <span className="text-[var(--lp-ink-muted)]">至</span>
            <input
              type="date"
              aria-label="结束日期"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-[30px] px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-xs text-[var(--lp-ink-primary)] lp-tabular"
            />
            <button
              type="submit"
              disabled={loading}
              className="h-[30px] px-3 rounded-[var(--lp-radius-xs)] lp-btn-primary font-medium disabled:opacity-50 cursor-pointer"
            >
              应用
            </button>
            <button
              type="button"
              onClick={() => setCustomOpen(false)}
              className="h-[30px] px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-canvas)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-secondary)] font-medium transition-colors duration-150 cursor-pointer"
            >
              收起
            </button>
          </div>
        </form>
      )}

      {error && (
        <div
          role="alert"
          className="shrink-0 mb-2.5 rounded-[var(--lp-radius-md)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3.5 py-2.5 text-[13px] font-medium"
        >
          {error}
        </div>
      )}

      {/* 2. Compact Single-Line 7-Day Reminder Capsule Strip */}
      {dueSoonSubscriptions.length > 0 && (
        <div
          role="region"
          aria-label="7天内订阅提醒"
          className="shrink-0 mb-1 rounded-[var(--lp-radius-md)] bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)] px-3.5 py-2 flex items-center justify-between gap-3 text-[12.5px]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-[15px] h-[15px] shrink-0" aria-hidden="true" />
            <p className="m-0 truncate" title={dueSoonSummaryText}>
              <strong className="font-semibold">
                7 天内有 {dueSoonSubscriptions.length} 项订阅提醒：
              </strong>
              <span>{dueSoonSummaryText}</span>
            </p>
          </div>
          <Link
            href="/subscriptions?status=dueSoon"
            className="inline-flex items-center gap-1 font-semibold text-[var(--lp-warning-fg)] hover:bg-[rgba(154,91,19,0.08)] px-1.5 py-0.5 rounded-[5px] whitespace-nowrap shrink-0 transition-colors"
          >
            <span>查看待处理</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* 3. Layered Glass 4-Column Core KPI Strip */}
      <section
        aria-label="核心支出指标"
        className="shrink-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 py-2"
      >
        {/* Col 1: Total Spend Hero */}
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            本期总支出
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[28px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(summary.totalCents)}
            </span>
            <ComparisonSpan
              metric={summary.comparisons.total.mom}
              suffix="环比"
              className="text-xs font-semibold"
            />
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular leading-[1.45]">
            同比 <ComparisonSpan metric={summary.comparisons.total.yoy} className="font-medium" />
            （去年同期 {formatCentsToYuan(summary.comparisons.total.yoy.baselineCents)}）
          </span>
        </div>

        {/* Col 2: Purchase Spend */}
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            购物支出
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[26px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(summary.purchaseTotalCents)}
            </span>
            <span className="text-xs font-semibold text-[var(--lp-ink-secondary)] lp-tabular">
              占 {summary.typeBreakdown.purchasePercentage}%
            </span>
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular leading-[1.45]">
            共 {summary.purchaseCount} 笔消费 · 环比{" "}
            <ComparisonSpan metric={summary.comparisons.purchase.mom} className="font-medium" />
          </span>
        </div>

        {/* Col 3: Subscription Spend (incl. Estimated) */}
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            订阅支出（含预计）
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[26px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(summary.subscriptionTotalCents)}
            </span>
            <span className="text-xs font-semibold text-[var(--lp-ink-secondary)] lp-tabular">
              占 {summary.typeBreakdown.subscriptionPercentage}%
            </span>
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular leading-[1.45]">
            已付 {formatCentsToYuan(summary.subscriptionTotals.paid)} · 待确认{" "}
            {formatCentsToYuan(summary.subscriptionTotals.pending)} · 预计{" "}
            {formatCentsToYuan(summary.subscriptionTotals.estimated)}
          </span>
        </div>

        {/* Col 4: Budget Remaining / Overspent OR Active Monthly Subscriptions */}
        {summary.budget && activeBudgetMetric ? (
          <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
            <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
              {activePreset === "this_month" ? "本月" : "本期"}预算
              {activeBudgetMetric.remainingCents < 0 ? "超支" : "剩余"}（
              {budgetBasis === "paid" ? "已付" : "含预计"}）
            </span>
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <span
                className={`text-[26px] leading-[1.2] font-medium tracking-[-0.025em] lp-tabular ${
                  activeBudgetMetric.remainingCents < 0
                    ? "text-[var(--lp-danger-fg)]"
                    : "text-[var(--lp-ink-primary)]"
                }`}
              >
                {formatCentsToYuan(Math.abs(activeBudgetMetric.remainingCents))}
              </span>
              <span
                className={`text-xs font-semibold lp-tabular ${toneTextClass(
                  getBudgetAlertTone(activeBudgetMetric.alertLevel),
                )}`}
              >
                已用 {activeBudgetMetric.usagePercent}%
              </span>
            </div>
            <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular leading-[1.45]">
              {summary.budget.remainingDays > 0
                ? `剩余 ${summary.budget.remainingDays} 天 · 日均可用 ${formatCentsToYuan(
                    activeBudgetMetric.dailyAvailableCents ?? 0,
                  )}`
                : `当期已结束 · 总预算 ${formatCentsToYuan(summary.budget.budgetCents)}`}
            </span>
          </div>
        ) : (
          <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
            <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
              在用订阅月均折算
            </span>
            <div className="flex items-baseline gap-1 flex-wrap">
              <span className="text-[26px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
                {formatCentsToYuan(activeMonthlyTotalCents)}
              </span>
              <span className="text-[13px] font-normal text-[var(--lp-ink-muted)]">
                / 月
              </span>
            </div>
            <span className="text-xs text-[var(--lp-ink-secondary)] leading-[1.45]">
              按当前周期折算的月均预测值
            </span>
          </div>
        )}
      </section>

      {dashboardEmpty ? (
        <section className="lp-glass-card flex-1 min-h-0 mt-3 rounded-[var(--lp-radius-lg)] px-8 py-12 text-center flex items-center justify-center">
          <div className="mx-auto max-w-md flex flex-col items-center gap-4">
            <div className="w-11 h-11 rounded-[var(--lp-radius-md)] bg-[var(--lp-accent-soft)] text-[var(--lp-accent-fg)] flex items-center justify-center">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[16px] font-semibold text-[var(--lp-ink-primary)] m-0">
                还没有记账数据
              </h2>
              <p className="text-[13.5px] text-[var(--lp-ink-secondary)] m-0">
                记录你的第一笔日常购物或添加周期订阅后，这里会自动展示支出趋势、月度预算健康度与分类明细。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <Link
                href="/purchases?new=1"
                className="h-[34px] px-4 rounded-[var(--lp-radius-sm)] lp-btn-primary text-[13px] font-medium inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>记第一笔</span>
              </Link>
              <Link
                href="/subscriptions?new=1"
                className="h-[34px] px-4 rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] border border-[var(--lp-glass-border)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-primary)] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>新增订阅</span>
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* 4. 1.55fr : 1fr Frosted Glass Dual Core Analytics Panels */}
          <section
            aria-label="支出趋势与预算健康度"
            className="shrink-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-4 py-2.5"
          >
            {/* Left Panel: Spending Trend Bar Chart */}
            <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-5 py-3.5 flex flex-col justify-between min-w-0">
              <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <h2 className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)] m-0">
                    {summary.trendGranularity === "day" ? "每日支出趋势" : "每月支出趋势"}
                  </h2>
                  {peakBucket && (
                    <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
                      峰值 {peakBucket.point.label} ·{" "}
                      <span className="font-semibold text-[var(--lp-accent-fg)]">
                        {formatCentsToYuan(peakBucket.point.totalCents)}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {chartMode === "stack" && (
                    <div className="hidden sm:inline-flex items-center gap-2.5 text-xs text-[var(--lp-ink-secondary)]">
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-[2px]"
                          style={{ background: themeOption.chartPrimary }}
                          aria-hidden="true"
                        />
                        购物
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-[2px] bg-[var(--lp-sub-accent)]"
                          aria-hidden="true"
                        />
                        订阅
                      </span>
                    </div>
                  )}

                  <div
                    role="group"
                    aria-label="柱状图模式"
                    className="inline-flex items-center gap-[2px] bg-[var(--lp-surface-strong)] p-[2px] rounded-[var(--lp-radius-sm)]"
                  >
                    <button
                      type="button"
                      aria-pressed={chartMode === "total"}
                      onClick={() => setChartMode("total")}
                      className={`h-[26px] px-2.5 rounded-[6px] text-xs whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                        chartMode === "total"
                          ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                          : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                      }`}
                    >
                      总支出
                    </button>
                    <button
                      type="button"
                      aria-pressed={chartMode === "stack"}
                      onClick={() => setChartMode("stack")}
                      className={`h-[26px] px-2.5 rounded-[6px] text-xs whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                        chartMode === "stack"
                          ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                          : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                      }`}
                    >
                      购物+订阅
                    </button>
                  </div>
                </div>
              </div>

              {!hasAnyTrendData ? (
                <div className="h-[156px] xl:h-[168px] flex flex-col items-center justify-center gap-2.5 text-[13px] text-[var(--lp-ink-muted)]">
                  <span>当前时间范围暂无支出记录</span>
                  <Link
                    href="/purchases?new=1"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--lp-accent-fg)] hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>记一笔购物</span>
                  </Link>
                </div>
              ) : (
                <div className="h-[156px] xl:h-[168px] w-full min-w-0">
                  {isClient ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={trendChartData}
                        margin={{ top: 10, right: 6, left: 6, bottom: 0 }}
                        barCategoryGap={trendChartData.length > 16 ? "18%" : "24%"}
                      >
                        <defs>
                          <linearGradient
                            id="lp-dashboard-peak-grad"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop offset="0%" stopColor={themeOption.chartPrimary} />
                            <stop offset="100%" stopColor={themeOption.chartSecondary} />
                          </linearGradient>
                        </defs>
                        <XAxis
                          dataKey="label"
                          tick={{ fill: themeOption.chartAxisTick, fontSize: 12 }}
                          axisLine={false}
                          tickLine={false}
                          interval="preserveStartEnd"
                          minTickGap={14}
                        />
                        <Tooltip
                          cursor={{ fill: themeOption.chartCursor, radius: 6 }}
                          content={
                            <TrendTooltipContent granularity={summary.trendGranularity} />
                          }
                        />
                        {chartMode === "total" ? (
                          <Bar
                            dataKey="totalYuan"
                            maxBarSize={48}
                            radius={[6, 6, 4, 4]}
                            isAnimationActive={false}
                          >
                            {trendChartData.map((entry, idx) => (
                              <Cell
                                key={entry.key}
                                fill={
                                  peakBucket?.index === idx
                                    ? "url(#lp-dashboard-peak-grad)"
                                    : themeOption.chartBarSoft
                                }
                              />
                            ))}
                          </Bar>
                        ) : (
                          <>
                            <Bar
                              dataKey="purchaseYuan"
                              stackId="spend"
                              maxBarSize={48}
                              radius={[4, 4, 4, 4]}
                              isAnimationActive={false}
                            >
                              {trendChartData.map((entry, idx) => (
                                <Cell
                                  key={entry.key}
                                  fill={
                                    peakBucket?.index === idx
                                      ? "url(#lp-dashboard-peak-grad)"
                                      : themeOption.chartStackMuted
                                  }
                                />
                              ))}
                            </Bar>
                            <Bar
                              dataKey="subscriptionYuan"
                              stackId="spend"
                              maxBarSize={48}
                              radius={[5, 5, 0, 0]}
                              isAnimationActive={false}
                            >
                              {trendChartData.map((entry, idx) => (
                                <Cell
                                  key={entry.key}
                                  fill={
                                    peakBucket?.index === idx
                                      ? themeOption.chartSubPeak
                                      : themeOption.chartSubPrimary
                                  }
                                />
                              ))}
                            </Bar>
                          </>
                        )}
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-end gap-2 px-2 pb-5">
                      {trendChartData.slice(0, 12).map((point) => (
                        <div
                          key={point.key}
                          className="flex-1 bg-[var(--lp-chart-bar-soft)] rounded-t-[6px]"
                          style={{ height: "28%" }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Panel: Monthly Budget Health */}
            <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-5 py-3.5 flex flex-col justify-between min-w-0">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3.5 flex-wrap">
                  <div className="flex items-baseline gap-2 flex-wrap min-w-0">
                    <h2 className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)] m-0">
                      {activePreset === "this_month" ? "月度预算健康度" : "本期预算健康度"}
                    </h2>
                    {summary.budget ? (
                      <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
                        总预算 {formatCentsToYuan(summary.budget.budgetCents)} ·{" "}
                        {BUDGET_SOURCE_LABELS[summary.budget.source]}
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--lp-ink-muted)]">
                        未配置总预算
                      </span>
                    )}
                  </div>

                  {summary.budget && (
                    <div
                      role="group"
                      aria-label="预算统计口径"
                      className="inline-flex items-center gap-[2px] bg-[var(--lp-surface-strong)] p-[2px] rounded-[var(--lp-radius-sm)] shrink-0"
                    >
                      <button
                        type="button"
                        aria-pressed={budgetBasis === "paid"}
                        onClick={() => setBudgetBasis("paid")}
                        className={`h-[26px] px-2.5 rounded-[4px] text-xs whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                          budgetBasis === "paid"
                            ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold"
                            : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                        }`}
                      >
                        已付
                      </button>
                      <button
                        type="button"
                        aria-pressed={budgetBasis === "estimated"}
                        onClick={() => setBudgetBasis("estimated")}
                        className={`h-[26px] px-2.5 rounded-[4px] text-xs whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                          budgetBasis === "estimated"
                            ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold"
                            : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                        }`}
                      >
                        含预计
                      </button>
                    </div>
                  )}
                </div>

                {summary.budget && activeBudgetMetric && budgetSegments.overspent && (
                  <div className="mb-2.5 flex items-center justify-between text-xs lp-tabular">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full font-semibold bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)]">
                      预算超支 {formatCentsToYuan(Math.abs(activeBudgetMetric.remainingCents))}
                    </span>
                    <span className="font-semibold text-[var(--lp-danger-fg)]">
                      已用 {activeBudgetMetric.usagePercent}%
                    </span>
                  </div>
                )}

                {/* 8px 3-Segment Health Progress Bar */}
                <div
                  className={`flex h-2 rounded-full overflow-hidden bg-[var(--lp-surface-strong)] gap-[2px] mb-3.5 ${
                    budgetSegments.overspent ? "ring-1 ring-[var(--lp-danger-fg)]/45" : ""
                  }`}
                  role="img"
                  aria-label="预算支出构成进度条"
                >
                  {budgetSegments.purchaseWidthPct > 0 && (
                    <div
                      className="bg-[var(--lp-ink-primary)] transition-all duration-200"
                      style={{ width: `${budgetSegments.purchaseWidthPct}%` }}
                    />
                  )}
                  {budgetSegments.subPaidWidthPct > 0 && (
                    <div
                      className="bg-[var(--lp-sub-accent)] transition-all duration-200"
                      style={{ width: `${budgetSegments.subPaidWidthPct}%` }}
                    />
                  )}
                  {budgetSegments.subEstimatedWidthPct > 0 && (
                    <div
                      className="bg-[var(--lp-accent)] transition-all duration-200"
                      style={{ width: `${budgetSegments.subEstimatedWidthPct}%` }}
                    />
                  )}
                </div>

                {/* 3-Row Structural Breakdown */}
                <div className="space-y-2.5 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[var(--lp-ink-secondary)]">
                      <span
                        className="w-2 h-2 rounded-[2px] bg-[var(--lp-ink-primary)] shrink-0"
                        aria-hidden="true"
                      />
                      购物消费
                    </span>
                    <span className="inline-flex items-baseline gap-2.5 lp-tabular">
                      <span className="font-medium text-[var(--lp-ink-primary)]">
                        {formatCentsToYuan(summary.purchaseTotalCents)}
                      </span>
                      <span className="text-xs text-[var(--lp-ink-muted)] w-11 text-right">
                        {budgetSegments.purchaseSharePct}%
                      </span>
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[var(--lp-ink-secondary)]">
                      <span
                        className="w-2 h-2 rounded-[2px] bg-[var(--lp-sub-accent)] shrink-0"
                        aria-hidden="true"
                      />
                      已付订阅
                    </span>
                    <span className="inline-flex items-baseline gap-2.5 lp-tabular">
                      <span className="font-medium text-[var(--lp-ink-primary)]">
                        {formatCentsToYuan(summary.subscriptionTotals.paid)}
                      </span>
                      <span className="text-xs text-[var(--lp-ink-muted)] w-11 text-right">
                        {budgetSegments.subPaidSharePct}%
                      </span>
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-2 ${
                        summary.budget && budgetBasis === "paid"
                          ? "text-[var(--lp-ink-muted)] line-through"
                          : "text-[var(--lp-ink-secondary)]"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-[2px] shrink-0 ${
                          summary.budget && budgetBasis === "paid"
                            ? "bg-[var(--lp-bar-selected)]"
                            : "bg-[var(--lp-accent)]"
                        }`}
                        aria-hidden="true"
                      />
                      待确认 / 预计订阅
                    </span>
                    <span className="inline-flex items-center gap-2 lp-tabular">
                      <span
                        className={
                          summary.budget && budgetBasis === "paid"
                            ? "font-medium text-[var(--lp-ink-muted)] line-through"
                            : "font-medium text-[var(--lp-ink-primary)]"
                        }
                      >
                        {formatCentsToYuan(subPendingAndEstimatedCents)}
                      </span>
                      {summary.budget && budgetBasis === "paid" ? (
                        <span className="inline-flex items-center justify-center px-2 h-[22px] rounded-full text-xs font-medium bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)] whitespace-nowrap">
                          未计入
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--lp-ink-muted)] w-11 text-right">
                          {budgetSegments.subEstimatedSharePct}%
                        </span>
                      )}
                    </span>
                  </div>
                </div>

                {!summary.budget && (
                  <p className="mt-3 mb-0 text-xs text-[var(--lp-ink-muted)] leading-relaxed">
                    当前区间未设月度总预算，以上为支出构成占比；可在设置页配置默认或单月预算。
                  </p>
                )}
              </div>

              <div className="mt-3.5 pt-3 border-t border-[var(--lp-hairline)] flex items-center justify-between gap-2 text-xs text-[var(--lp-ink-secondary)] lp-tabular">
                <span className="truncate">
                  在用订阅月均折算{" "}
                  <strong className="font-semibold text-[var(--lp-ink-primary)]">
                    {formatCentsToYuan(activeMonthlyTotalCents)} / 月
                  </strong>
                </span>
                <Link
                  href="/settings#budgets"
                  className="text-[12.5px] font-medium text-[var(--lp-accent-fg)] hover:underline whitespace-nowrap shrink-0"
                >
                  {summary.budget ? "调整预算 →" : "设置预算 →"}
                </Link>
              </div>
            </div>
          </section>

          {/* 5. Bottom Borderless Insight Ledger (Tabbed) */}
          <section
            aria-label="支出结构与明细洞察"
            className="flex-1 min-h-0 flex flex-col pt-0.5"
          >
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 mb-2">
              <div
                role="tablist"
                aria-label="洞察维度切换"
                className="inline-flex items-center gap-[3px] bg-[var(--lp-surface)] border border-[var(--lp-glass-border)] p-[3px] rounded-[var(--lp-radius-sm)] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={insightTab === "categories"}
                  onClick={() => setInsightTab("categories")}
                  className={`h-7 px-3 rounded-[4px] text-[12.5px] whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                    insightTab === "categories"
                      ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                      : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                  }`}
                >
                  分类占比与预算
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={insightTab === "providers"}
                  onClick={() => setInsightTab("providers")}
                  className={`h-7 px-3 rounded-[4px] text-[12.5px] whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                    insightTab === "providers"
                      ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                      : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                  }`}
                >
                  服务商 Top 10
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={insightTab === "composition"}
                  onClick={() => setInsightTab("composition")}
                  className={`h-7 px-3 rounded-[4px] text-[12.5px] whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                    insightTab === "composition"
                      ? "bg-[var(--lp-canvas)] text-[var(--lp-ink-primary)] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                      : "font-medium text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
                  }`}
                >
                  购订构成对比
                </button>
              </div>

              <div className="text-[12.5px] text-[var(--lp-ink-muted)] lp-tabular">
                {insightTab === "categories" && (
                  <span>
                    共 {summary.categoryBreakdown.length} 个分类
                    {exceededCategoriesCount > 0
                      ? ` · ${exceededCategoriesCount} 项超支`
                      : ""}
                  </span>
                )}
                {insightTab === "providers" && (
                  <span>
                    前 {summary.providerBreakdown.length} 名服务商 · 不含未填项
                  </span>
                )}
                {insightTab === "composition" && (
                  <span>
                    本期合计 {formatCentsToYuan(summary.totalCents)}
                  </span>
                )}
              </div>
            </div>

            <div className="lp-glass-table flex-1 min-h-0 flex flex-col rounded-[var(--lp-radius-lg)] overflow-hidden">
            {/* Tab 1: Category Share & Budget Progress */}
            {insightTab === "categories" && (
              <div className="flex-1 min-h-0 w-full overflow-auto flex flex-col">
                {summary.categoryBreakdown.length === 0 ? (
                  <div className="flex-1 min-h-[120px] flex items-center justify-center py-8 text-center text-[13.5px] text-[var(--lp-ink-muted)]">
                    {summary.range.label} 暂无分类支出记录
                  </div>
                ) : (
                  <table className="w-full table-fixed border-collapse text-left">
                    <colgroup>
                      <col className="w-[18%]" />
                      <col className="w-[136px]" />
                      <col className="w-[84px]" />
                      <col className="w-[172px]" />
                      <col />
                      <col className="w-[104px]" />
                    </colgroup>
                    <thead className="sticky top-0 z-10 lp-glass-thead">
                      <tr className="shadow-[inset_0_-1px_0_var(--lp-hairline-strong)] text-xs font-semibold tracking-[0.01em] text-[var(--lp-ink-muted)]">
                        <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">分类</th>
                        <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                          本期金额
                        </th>
                        <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                          占比
                        </th>
                        <th className="py-2.5 pl-6 pr-3 text-left align-middle whitespace-nowrap">
                          环比 / 同比
                        </th>
                        <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">
                          预算执行（{budgetBasis === "paid" ? "已付" : "含预计"}）
                        </th>
                        <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                          操作
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.categoryBreakdown.map((item) => {
                        const catMetric = item.budget
                          ? getActiveBudgetMetric(item.budget, budgetBasis)
                          : null;
                        const overspent =
                          catMetric !== null && catMetric.remainingCents < 0;

                        return (
                          <tr
                            key={item.categoryId}
                            className="h-12 border-b border-[var(--lp-hairline)] hover:bg-[var(--lp-table-row-hover)] transition-colors duration-150 text-[13.5px]"
                          >
                            <td className="py-2.5 px-3 text-left align-middle whitespace-nowrap">
                              <CategoryBadge
                                name={item.categoryName}
                                color={item.color}
                              />
                            </td>
                            <td className="py-2.5 px-3 text-right align-middle font-semibold text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
                              {formatCentsToYuan(item.totalCents)}
                            </td>
                            <td className="py-2.5 px-3 text-right align-middle text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap">
                              {item.percentage}%
                            </td>
                            <td className="py-2.5 pl-6 pr-3 text-left align-middle text-xs lp-tabular whitespace-nowrap">
                              <ComparisonSpan
                                metric={item.comparison.mom}
                                className="font-semibold"
                              />
                              <span className="text-[var(--lp-ink-muted)] mx-1.5">/</span>
                              <ComparisonSpan metric={item.comparison.yoy} />
                            </td>
                            <td className="py-2.5 px-3 text-left align-middle">
                              {catMetric ? (
                                <div className="flex items-center gap-3 min-w-0 lp-tabular">
                                  <div className="flex-1 min-w-[60px] h-1.5 rounded-full bg-[var(--lp-surface-strong)] overflow-hidden">
                                    <div
                                      className="h-full rounded-full"
                                      style={{
                                        width: `${Math.min(100, Math.max(0, catMetric.usagePercent))}%`,
                                        backgroundColor: budgetBarFillColor(
                                          catMetric.alertLevel,
                                        ),
                                      }}
                                    />
                                  </div>
                                  <span
                                    className={`text-xs font-semibold w-12 text-right shrink-0 whitespace-nowrap ${toneTextClass(
                                      getBudgetAlertTone(catMetric.alertLevel),
                                    )}`}
                                  >
                                    {catMetric.usagePercent}%
                                  </span>
                                  <span
                                    className={`text-xs min-w-[104px] text-right shrink-0 whitespace-nowrap ${
                                      overspent
                                        ? "font-semibold text-[var(--lp-danger-fg)]"
                                        : "text-[var(--lp-ink-secondary)]"
                                    }`}
                                  >
                                    {overspent
                                      ? `超支 ${formatCentsToYuan(
                                          Math.abs(catMetric.remainingCents),
                                        )}`
                                      : `剩 ${formatCentsToYuan(catMetric.remainingCents)}`}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-xs text-[var(--lp-ink-muted)] whitespace-nowrap">
                                  未设预算
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                              <Link
                                href={buildCategoryPurchasesHref(
                                  item.categoryId,
                                  summary.range,
                                )}
                                className="inline-flex items-center h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-ink-secondary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-strong)] hover:text-[var(--lp-ink-primary)] whitespace-nowrap transition-colors duration-150"
                              >
                                查看流水
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Tab 2: Providers Top 10 */}
            {insightTab === "providers" && (
              <div className="flex-1 min-h-0 w-full overflow-auto flex flex-col">
                {summary.providerBreakdown.length === 0 ? (
                  <div className="flex-1 min-h-[120px] flex items-center justify-center py-8 text-center text-[13.5px] text-[var(--lp-ink-muted)]">
                    当前区间暂无已填写服务商的消费记录
                  </div>
                ) : (
                  <table className="w-full table-fixed border-collapse text-left">
                    <colgroup>
                      <col className="w-[64px]" />
                      <col className="w-[28%]" />
                      <col />
                      <col className="w-[156px]" />
                      <col className="w-[104px]" />
                      <col className="w-[104px]" />
                    </colgroup>
                    <thead className="sticky top-0 z-10 lp-glass-thead">
                      <tr className="shadow-[inset_0_-1px_0_var(--lp-hairline-strong)] text-xs font-semibold tracking-[0.01em] text-[var(--lp-ink-muted)]">
                        <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">排名</th>
                        <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">服务商</th>
                        <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">相对规模</th>
                        <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                          合计（人民币）
                        </th>
                        <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                          占总支出
                        </th>
                        <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                          操作
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.providerBreakdown.map((row, idx) => {
                        const sharePct =
                          summary.totalCents > 0
                            ? roundOneDecimal((row.totalCents / summary.totalCents) * 100)
                            : 0;
                        const relWidthPct =
                          topProviderMaxCents > 0
                            ? Math.max(4, (row.totalCents / topProviderMaxCents) * 100)
                            : 0;

                        return (
                          <tr
                            key={row.provider}
                            className="h-12 border-b border-[var(--lp-hairline)] hover:bg-[var(--lp-table-row-hover)] transition-colors duration-150 text-[13.5px]"
                          >
                            <td className="py-2.5 px-3 text-left align-middle text-xs font-semibold text-[var(--lp-ink-muted)] lp-tabular whitespace-nowrap">
                              {idx + 1}
                            </td>
                            <td
                              title={row.provider}
                              className="py-2.5 px-3 text-left align-middle font-medium text-[var(--lp-ink-primary)] truncate"
                            >
                              {row.provider}
                            </td>
                            <td className="py-2.5 px-3 text-left align-middle">
                              <div className="h-1.5 rounded-full bg-[var(--lp-surface-strong)] overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${relWidthPct}%`,
                                    backgroundColor:
                                      idx === 0
                                        ? "var(--lp-accent)"
                                        : "var(--lp-ink-primary)",
                                  }}
                                />
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right align-middle font-semibold text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
                              {formatCentsToYuan(row.totalCents)}
                            </td>
                            <td className="py-2.5 px-3 text-right align-middle text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap">
                              {sharePct}%
                            </td>
                            <td className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                              <Link
                                href={buildProviderPurchasesHref(
                                  row.provider,
                                  summary.range,
                                )}
                                className="inline-flex items-center h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-ink-secondary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-strong)] hover:text-[var(--lp-ink-primary)] whitespace-nowrap transition-colors duration-150"
                              >
                                查看流水
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Tab 3: Purchase vs Subscription Composition */}
            {insightTab === "composition" && (
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 flex flex-col">
                {summary.totalCents === 0 ? (
                  <div className="flex-1 min-h-[120px] flex items-center justify-center py-8 text-center text-[13.5px] text-[var(--lp-ink-muted)]">
                    {summary.range.label} 暂无消费构成数据
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-[var(--lp-ink-secondary)] lp-tabular">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--lp-ink-primary)]">
                          <span
                            className="w-2 h-2 rounded-[2px] bg-[var(--lp-ink-primary)]"
                            aria-hidden="true"
                          />
                          购物记录 {summary.typeBreakdown.purchasePercentage}%
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--lp-sub-accent)]">
                          <span
                            className="w-2 h-2 rounded-[2px] bg-[var(--lp-sub-accent)]"
                            aria-hidden="true"
                          />
                          订阅支出 {summary.typeBreakdown.subscriptionPercentage}%
                        </span>
                      </div>
                      <div className="flex h-2.5 rounded-full overflow-hidden bg-[var(--lp-surface-strong)] gap-[2px]">
                        {summary.typeBreakdown.purchasePercentage > 0 && (
                          <div
                            className="bg-[var(--lp-ink-primary)] transition-all duration-200"
                            style={{
                              width: `${summary.typeBreakdown.purchasePercentage}%`,
                            }}
                          />
                        )}
                        {summary.typeBreakdown.subscriptionPercentage > 0 && (
                          <div
                            className="bg-[var(--lp-sub-accent)] transition-all duration-200"
                            style={{
                              width: `${summary.typeBreakdown.subscriptionPercentage}%`,
                            }}
                          />
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-5 py-4 space-y-2">
                        <div className="flex items-center justify-between text-xs font-medium text-[var(--lp-ink-secondary)]">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-[2px] bg-[var(--lp-ink-primary)]"
                              aria-hidden="true"
                            />
                            一次性购物消费
                          </span>
                          <span className="lp-tabular font-semibold text-[var(--lp-ink-primary)]">
                            占 {summary.typeBreakdown.purchasePercentage}%
                          </span>
                        </div>
                        <div className="text-[24px] font-medium tracking-[-0.02em] text-[var(--lp-ink-primary)] lp-tabular">
                          {formatCentsToYuan(summary.typeBreakdown.purchaseCents)}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--lp-ink-secondary)] lp-tabular">
                          <span>共 {summary.purchaseCount} 笔消费</span>
                          <span>
                            环比{" "}
                            <ComparisonSpan
                              metric={summary.comparisons.purchase.mom}
                              className="font-semibold"
                            />
                            <span className="mx-1.5 text-[var(--lp-ink-muted)]">/</span>
                            同比 <ComparisonSpan metric={summary.comparisons.purchase.yoy} />
                          </span>
                        </div>
                      </div>

                      <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-5 py-4 space-y-2">
                        <div className="flex items-center justify-between text-xs font-medium text-[var(--lp-ink-secondary)]">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-[2px] bg-[var(--lp-sub-accent)]"
                              aria-hidden="true"
                            />
                            周期性订阅支出（含预计）
                          </span>
                          <span className="lp-tabular font-semibold text-[var(--lp-sub-accent)]">
                            占 {summary.typeBreakdown.subscriptionPercentage}%
                          </span>
                        </div>
                        <div className="text-[24px] font-medium tracking-[-0.02em] text-[var(--lp-ink-primary)] lp-tabular">
                          {formatCentsToYuan(summary.typeBreakdown.subscriptionCents)}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--lp-ink-secondary)] lp-tabular">
                          <span>
                            本期 {summary.dueSubscriptionCount} 笔 · 已付{" "}
                            {formatCentsToYuan(summary.subscriptionTotals.paid)} · 待确认{" "}
                            {formatCentsToYuan(summary.subscriptionTotals.pending)} · 预计{" "}
                            {formatCentsToYuan(summary.subscriptionTotals.estimated)}
                          </span>
                          <span>
                            环比{" "}
                            <ComparisonSpan
                              metric={summary.comparisons.subscription.mom}
                              className="font-semibold"
                            />
                            <span className="mx-1.5 text-[var(--lp-ink-muted)]">/</span>
                            同比{" "}
                            <ComparisonSpan metric={summary.comparisons.subscription.yoy} />
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
