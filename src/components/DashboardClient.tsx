"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  PiggyBank,
  Plus,
  Repeat,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BudgetAlertLevel, BudgetDualStatus, BudgetMetric } from "@/lib/budgets";
import { formatCentsToYuan, isDashboardEmpty } from "@/lib/finance";
import type { DashboardPayload } from "@/lib/queries";
import type { ComparisonMetric, DashboardPreset, DualPeriodComparison } from "@/lib/stats";
import { CategoryBadge } from "./CategoryBadge";

const PRESET_OPTIONS: ReadonlyArray<{ id: Exclude<DashboardPreset, "custom">; label: string }> = [
  { id: "this_month", label: "本月" },
  { id: "last_month", label: "上月" },
  { id: "this_year", label: "今年" },
  { id: "last_year", label: "去年" },
  { id: "last_12_months", label: "最近 12 个月" },
];

const BUDGET_SOURCE_LABELS: Record<BudgetDualStatus["source"], string> = {
  default: "沿用默认",
  override: "月度覆盖",
  mixed: "默认+覆盖",
};

function useIsClient(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function alertBarColor(level: BudgetAlertLevel): string {
  if (level === "exceeded") return "bg-rose-500";
  if (level === "warning") return "bg-amber-400";
  return "bg-emerald-500";
}

function alertTextColor(level: BudgetAlertLevel): string {
  if (level === "exceeded") return "text-rose-700";
  if (level === "warning") return "text-amber-700";
  return "text-emerald-700";
}

function alertBadgeStyle(level: BudgetAlertLevel): string {
  if (level === "exceeded") return "bg-rose-50 text-rose-700 border-rose-200";
  if (level === "warning") return "bg-amber-50 text-amber-800 border-amber-200";
  return "bg-emerald-50 text-emerald-700 border-emerald-200";
}

function comparisonTextColor(metric: ComparisonMetric): string {
  if (metric.changePercent === null || metric.changePercent === 0) return "text-slate-500";
  return metric.changePercent > 0 ? "text-rose-600" : "text-emerald-600";
}

function ComparisonInline({
  label,
  metric,
  showBaseline = false,
}: {
  label: string;
  metric: ComparisonMetric;
  showBaseline?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1 text-xs tabular-nums">
      <span className="text-slate-500">{label}</span>
      <span className={`font-medium ${comparisonTextColor(metric)}`}>
        {metric.displayPercent}
      </span>
      {showBaseline && (
        <span className="text-slate-400">（{formatCentsToYuan(metric.baselineCents)}）</span>
      )}
    </span>
  );
}

function DualComparisonBlock({
  comparison,
  showBaselines = false,
}: {
  comparison: DualPeriodComparison;
  showBaselines?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <ComparisonInline label="环比" metric={comparison.mom} showBaseline={showBaselines} />
      <ComparisonInline label="同比" metric={comparison.yoy} showBaseline={showBaselines} />
    </div>
  );
}

function BudgetMetricPanel({
  title,
  subtitle,
  metric,
  remainingDays,
}: {
  title: string;
  subtitle: string;
  metric: BudgetMetric;
  remainingDays: number;
}) {
  const barWidth = Math.min(100, Math.max(0, metric.usagePercent));
  const overspent = metric.remainingCents < 0;

  return (
    <div className="rounded-lg border border-slate-200/80 bg-slate-50/50 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-800">{title}</div>
          <div className="text-[11px] text-slate-500">{subtitle}</div>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-xs font-semibold border tabular-nums ${alertBadgeStyle(metric.alertLevel)}`}
        >
          {metric.usagePercent}%
        </span>
      </div>

      <div className="w-full h-2.5 rounded-full bg-slate-200/80 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${alertBarColor(metric.alertLevel)}`}
          style={{ width: `${barWidth}%` }}
        />
      </div>

      <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
        <div>
          <div className="text-slate-500">已用</div>
          <div className="font-semibold text-slate-900 mt-0.5">
            {formatCentsToYuan(metric.usedCents)}
          </div>
        </div>
        <div>
          <div className="text-slate-500">{overspent ? "超支" : "剩余"}</div>
          <div
            className={`font-semibold mt-0.5 ${overspent ? "text-rose-600" : "text-slate-900"}`}
          >
            {overspent
              ? formatCentsToYuan(Math.abs(metric.remainingCents))
              : formatCentsToYuan(metric.remainingCents)}
          </div>
        </div>
        <div>
          <div className="text-slate-500">日均可用</div>
          <div className={`font-semibold mt-0.5 ${alertTextColor(metric.alertLevel)}`}>
            {metric.dailyAvailableCents !== null && remainingDays > 0
              ? formatCentsToYuan(metric.dailyAvailableCents)
              : "—"}
          </div>
        </div>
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
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [activePreset, setActivePreset] = useState<DashboardPreset>(initialData.summary.range.preset);
  const [customOpen, setCustomOpen] = useState(initialData.summary.range.preset === "custom");
  const [customFrom, setCustomFrom] = useState(initialData.summary.range.from);
  const [customTo, setCustomTo] = useState(initialData.summary.range.to);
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

  const pieCategories = summary.categoryBreakdown.filter((c) => c.totalCents > 0);
  const typeChartData = [
    {
      name: "购物记录",
      value: summary.typeBreakdown.purchaseCents,
      color: "#4f46e5",
    },
    {
      name: "订阅支出",
      value: summary.typeBreakdown.subscriptionCents,
      color: "#0d9488",
    },
  ].filter((item) => item.value > 0);

  return (
    <div className="space-y-6">
      {/* Header & Range Controls */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                支出统计看板
              </h1>
              {summary.isIncompleteMonth && (
                <span
                  title="当前所选区间包含尚未结束的当期月份"
                  className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200"
                >
                  未完整月份
                </span>
              )}
            </div>
            <p className="text-sm text-slate-500 mt-1">
              {summary.range.label}（{summary.range.from} 至 {summary.range.to}）
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/purchases?new=1"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>记一笔购物</span>
            </Link>
            <Link
              href="/subscriptions?new=1"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs"
            >
              <Plus className="w-4 h-4" />
              <span>新增订阅</span>
            </Link>
          </div>
        </div>

        {/* Date Range Preset Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-2xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-4 h-4 text-slate-400 mr-1" />
            {PRESET_OPTIONS.map((opt) => {
              const active = !customOpen && activePreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={loading}
                  onClick={() => handleSelectPreset(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 ${
                    active
                      ? "bg-indigo-600 text-white shadow-2xs"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={loading}
              onClick={() => setCustomOpen((prev) => !prev)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 ${
                customOpen || activePreset === "custom"
                  ? "bg-indigo-600 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              自定义日期
            </button>
          </div>

          {customOpen && (
            <form onSubmit={handleApplyCustom} className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="开始日期"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-8 px-2 text-xs border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <span className="text-xs text-slate-400">至</span>
              <input
                type="date"
                aria-label="结束日期"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-8 px-2 text-xs border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                disabled={loading}
                className="h-8 px-3 rounded-md text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
              >
                应用
              </button>
            </form>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Due Soon Alert Banner */}
      {dueSoonSubscriptions.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="text-sm text-amber-950 min-w-0">
              <span className="font-semibold">
                7 天内有 {dueSoonSubscriptions.length} 项订阅提醒：
              </span>
              <span className="text-amber-900 ml-1">
                {dueSoonSubscriptions
                  .map((s) =>
                    s.reminderKind === "trial"
                      ? `${s.name}（试用即将结束 · ${s.trialEndDate}）`
                      : s.reminderKind === "expiry"
                        ? `${s.name}（到期不续 · ${s.nextBillingDate}）`
                        : `${s.name}（${
                            s.daysUntilNextBilling === 0
                              ? "今日扣费"
                              : `${s.daysUntilNextBilling}天后`
                          } · ${formatCentsToYuan(s.amountCents)}）`,
                  )
                  .join("，")}
              </span>
            </div>
          </div>
          <Link
            href="/subscriptions"
            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-amber-950 shrink-0"
          >
            <span>管理订阅</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* Budget Overview Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <PiggyBank className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              {activePreset === "this_month" ? "本月预算" : "本期预算"}
            </h2>
            {summary.budget && (
              <>
                <span className="text-lg font-bold text-slate-900 tabular-nums">
                  {formatCentsToYuan(summary.budget.budgetCents)}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-medium">
                  {BUDGET_SOURCE_LABELS[summary.budget.source]}
                </span>
                <span className="text-xs text-slate-500">
                  {summary.budget.remainingDays > 0
                    ? `本期剩余 ${summary.budget.remainingDays} 天`
                    : "当期已结束"}
                </span>
              </>
            )}
          </div>

          <Link
            href="/settings#budgets"
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
          >
            <span>{summary.budget ? "调整预算" : "设置预算"}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {summary.budget ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <BudgetMetricPanel
              title="已付口径"
              subtitle="购物记录 + 已付订阅"
              metric={summary.budget.paid}
              remainingDays={summary.budget.remainingDays}
            />
            <BudgetMetricPanel
              title="含预计口径"
              subtitle="购物 + 已付 + 待确认 + 预计订阅"
              metric={summary.budget.withEstimated}
              remainingDays={summary.budget.remainingDays}
            />
          </div>
        ) : (
          <div className="text-xs text-slate-500">
            暂未配置当前时间范围对应的月度总预算。可在设置页设定每月默认总预算或单月覆盖值。
          </div>
        )}
      </section>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
            <span>{summary.range.label} 总支出</span>
            {summary.isIncompleteMonth && (
              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px]">
                未完整月份
              </span>
            )}
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.totalCents)}
          </div>
          <div className="space-y-1">
            <ComparisonInline label="环比" metric={summary.comparisons.total.mom} showBaseline />
            <div>
              <ComparisonInline label="同比" metric={summary.comparisons.total.yoy} showBaseline />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>购物支出</span>
            <ShoppingBag className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.purchaseTotalCents)}
          </div>
          <div className="text-xs text-slate-500">
            共 {summary.purchaseCount} 笔 · 占总支出{" "}
            <span className="font-medium text-slate-700">
              {summary.typeBreakdown.purchasePercentage}%
            </span>
          </div>
          <DualComparisonBlock comparison={summary.comparisons.purchase} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>订阅支出（含预计）</span>
            <Repeat className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.subscriptionTotalCents)}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
            <span className="text-emerald-700">
              已付 {formatCentsToYuan(summary.subscriptionTotals.paid)}
            </span>
            <span className="text-amber-700">
              待确认 {formatCentsToYuan(summary.subscriptionTotals.pending)}
            </span>
            <span className="text-indigo-700">
              预计 {formatCentsToYuan(summary.subscriptionTotals.estimated)}
            </span>
          </div>
          <div className="text-xs text-slate-500">
            本期扣费 {summary.dueSubscriptionCount} 笔 · 占总支出{" "}
            <span className="font-medium text-slate-700">
              {summary.typeBreakdown.subscriptionPercentage}%
            </span>
          </div>
          <DualComparisonBlock comparison={summary.comparisons.subscription} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="text-xs font-medium text-slate-500">在用订阅每月合计（折算）</div>
          <div className="text-2xl font-bold text-indigo-700 tabular-nums">
            {formatCentsToYuan(activeMonthlyTotalCents)}
            <span className="text-xs font-normal text-slate-500 ml-1">/ 月</span>
          </div>
          <div className="text-xs text-slate-500">按当前周期折算的月均预测值</div>
        </div>
      </div>

      {dashboardEmpty ? (
        <section className="bg-white border border-slate-200 rounded-xl p-10 shadow-2xs text-center">
          <div className="mx-auto max-w-md flex flex-col items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Wallet className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-slate-900">还没有记账数据</h2>
              <p className="text-sm text-slate-500">
                记录你的第一笔日常购物或添加周期订阅后，这里会自动展示支出统计、预算进度、分类占比与趋势。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <Link
                href="/purchases?new=1"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>记第一笔</span>
              </Link>
              <Link
                href="/subscriptions?new=1"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs"
              >
                <Plus className="w-4 h-4" />
                <span>新增订阅</span>
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* Pie Charts Row */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Category Pie Chart + Category Budget Progress & Comparisons */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">分类占比与预算进度</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    汇总选定区间内各分类支出、环比/同比及预算执行进度
                  </p>
                </div>
                <span className="text-xs font-medium text-slate-400 shrink-0 whitespace-nowrap">
                  {summary.categoryBreakdown.length} 个分类
                </span>
              </div>

              {summary.categoryBreakdown.length === 0 ? (
                <div className="h-72 flex flex-col items-center justify-center gap-3 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
                  <span>{summary.range.label} 暂无分类支出</span>
                  <Link
                    href="/purchases?new=1"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-indigo-600 bg-indigo-50 hover:bg-indigo-100"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>记一笔购物</span>
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-12 gap-4 items-start">
                  <div className="col-span-12 sm:col-span-5 h-72 min-w-0">
                    {pieCategories.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
                        本期暂无支出
                      </div>
                    ) : isClient ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={pieCategories}
                            dataKey="totalCents"
                            nameKey="categoryName"
                            cx="50%"
                            cy="50%"
                            innerRadius={52}
                            outerRadius={86}
                            paddingAngle={2}
                            isAnimationActive={false}
                          >
                            {pieCategories.map((entry) => (
                              <Cell key={entry.categoryId} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(value) => formatCentsToYuan(Number(value ?? 0))}
                            contentStyle={{
                              borderRadius: "8px",
                              borderColor: "#e2e8f0",
                              fontSize: "12px",
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        图表加载中...
                      </div>
                    )}
                  </div>

                  <div className="col-span-12 sm:col-span-7 space-y-2.5 max-h-96 overflow-y-auto pr-1">
                    {summary.categoryBreakdown.map((item) => {
                      const catBudget = item.budget;
                      return (
                        <div
                          key={item.categoryId}
                          className="py-2 border-b border-slate-100 last:border-0 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <CategoryBadge name={item.categoryName} color={item.color} />
                            <div className="text-right tabular-nums">
                              <span className="font-semibold text-slate-800">
                                {formatCentsToYuan(item.totalCents)}
                              </span>
                              <span className="text-xs text-slate-400 ml-1.5">
                                {item.percentage}%
                              </span>
                            </div>
                          </div>

                          <DualComparisonBlock comparison={item.comparison} />

                          {catBudget && (
                            <div className="space-y-1 pt-0.5">
                              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] tabular-nums">
                                <span className="text-slate-500">
                                  预算 {formatCentsToYuan(catBudget.budgetCents)} · 已付{" "}
                                  {catBudget.paid.usagePercent}%
                                  {catBudget.withEstimated.usedCents !==
                                    catBudget.paid.usedCents &&
                                    ` · 含预计 ${catBudget.withEstimated.usagePercent}%`}
                                </span>
                                <span className={alertTextColor(catBudget.withEstimated.alertLevel)}>
                                  {catBudget.withEstimated.remainingCents < 0
                                    ? `超支 ${formatCentsToYuan(
                                        Math.abs(catBudget.withEstimated.remainingCents),
                                      )}`
                                    : `剩 ${formatCentsToYuan(catBudget.withEstimated.remainingCents)}`}
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${alertBarColor(
                                    catBudget.withEstimated.alertLevel,
                                  )}`}
                                  style={{
                                    width: `${Math.min(100, Math.max(0, catBudget.withEstimated.usagePercent))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Purchase vs Subscription Ratio */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">购物 vs 订阅占比</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    对比选定区间内一次性购物消费与周期性订阅扣费比例及同环比
                  </p>
                </div>
              </div>

              {typeChartData.length === 0 ? (
                <div className="h-72 flex flex-col items-center justify-center gap-3 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
                  <span>{summary.range.label} 暂无支出数据</span>
                  <div className="flex items-center gap-2">
                    <Link
                      href="/purchases?new=1"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-indigo-600 bg-indigo-50 hover:bg-indigo-100"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>记一笔购物</span>
                    </Link>
                    <Link
                      href="/subscriptions?new=1"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200/70"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>新增订阅</span>
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-12 gap-4 items-center">
                  <div className="col-span-12 sm:col-span-6 h-72 min-w-0">
                    {isClient ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={typeChartData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={56}
                            outerRadius={92}
                            paddingAngle={3}
                            isAnimationActive={false}
                          >
                            {typeChartData.map((entry) => (
                              <Cell key={entry.name} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(value) => formatCentsToYuan(Number(value ?? 0))}
                            contentStyle={{
                              borderRadius: "8px",
                              borderColor: "#e2e8f0",
                              fontSize: "12px",
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        图表加载中...
                      </div>
                    )}
                  </div>

                  <div className="col-span-12 sm:col-span-6 space-y-4">
                    <div className="p-4 rounded-lg bg-indigo-50/70 border border-indigo-100 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs text-indigo-700 font-medium">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 shrink-0" />
                          购物记录
                        </span>
                        <span className="tabular-nums shrink-0">{summary.typeBreakdown.purchasePercentage}%</span>
                      </div>
                      <div className="text-xl font-bold text-slate-900 tabular-nums">
                        {formatCentsToYuan(summary.typeBreakdown.purchaseCents)}
                      </div>
                      <div className="text-xs text-slate-500">共 {summary.purchaseCount} 笔消费</div>
                      <DualComparisonBlock comparison={summary.comparisons.purchase} />
                    </div>

                    <div className="p-4 rounded-lg bg-teal-50/70 border border-teal-100 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs text-teal-700 font-medium">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span className="w-2.5 h-2.5 rounded-full bg-teal-600 shrink-0" />
                          订阅支出（含预计）
                        </span>
                        <span className="tabular-nums shrink-0">{summary.typeBreakdown.subscriptionPercentage}%</span>
                      </div>
                      <div className="text-xl font-bold text-slate-900 tabular-nums">
                        {formatCentsToYuan(summary.typeBreakdown.subscriptionCents)}
                      </div>
                      <div className="text-xs text-slate-500">
                        本期扣费 {summary.dueSubscriptionCount} 笔订阅
                      </div>
                      <DualComparisonBlock comparison={summary.comparisons.subscription} />
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
            <h2 className="font-semibold text-slate-900">按服务商汇总</h2>
            <p className="mt-1 mb-3 text-xs text-slate-500">
              {summary.range.label} 购物与应付订阅合计 · 前 10 名，不含未填写服务商的记录
            </p>
            {summary.providerBreakdown.length === 0 ? (
              <p className="py-4 text-sm text-slate-400">当前区间暂无服务商记录</p>
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th>服务商</th>
                    <th className="text-right">合计（人民币）</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.providerBreakdown.map((row) => (
                    <tr key={row.provider} className="border-b border-slate-100 last:border-0">
                      <td className="py-2 break-all">{row.provider}</td>
                      <td className="text-right tabular-nums">{formatCentsToYuan(row.totalCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* Trend Bar Chart */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {summary.trendGranularity === "day" ? "每日支出趋势" : "每月支出趋势"}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {summary.range.from} 至 {summary.range.to} 的购物与订阅支出对比（单位：元）
                </p>
              </div>
            </div>

            {!hasAnyTrendData ? (
              <div className="h-80 flex flex-col items-center justify-center gap-3 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
                <span>当前时间范围暂无支出记录</span>
                <Link
                  href="/purchases?new=1"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-indigo-600 bg-indigo-50 hover:bg-indigo-100"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>记一笔购物</span>
                </Link>
              </div>
            ) : (
              <div className="h-80 w-full min-w-0">
                {isClient ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={summary.trend.map((point) => ({
                        ...point,
                        purchaseYuan: Number((point.purchaseCents / 100).toFixed(2)),
                        subscriptionYuan: Number((point.subscriptionCents / 100).toFixed(2)),
                      }))}
                      margin={{ top: 10, right: 16, left: 4, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: "#64748b", fontSize: 12 }}
                        axisLine={{ stroke: "#cbd5e1" }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: "#64748b", fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => `¥${v}`}
                      />
                      <Tooltip
                        formatter={(value, name) => [
                          `¥${Number(value ?? 0).toLocaleString("zh-CN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}`,
                          String(name),
                        ]}
                        labelFormatter={(label) =>
                          `${summary.trendGranularity === "day" ? "日期" : "月份"}：${String(label)}`
                        }
                        contentStyle={{
                          borderRadius: "8px",
                          borderColor: "#e2e8f0",
                          fontSize: "12px",
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
                      <Bar
                        dataKey="purchaseYuan"
                        name="购物记录"
                        stackId="spend"
                        fill="#4f46e5"
                        maxBarSize={48}
                        radius={[0, 0, 0, 0]}
                        isAnimationActive={false}
                      />
                      <Bar
                        dataKey="subscriptionYuan"
                        name="订阅支出"
                        stackId="spend"
                        fill="#0d9488"
                        maxBarSize={48}
                        radius={[4, 4, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    图表加载中...
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
