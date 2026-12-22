"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  Repeat,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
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
import {
  formatCentsToYuan,
  getCurrentYearMonth,
  isDashboardEmpty,
  shiftYearMonth,
  type MonthlyDashboardSummary,
} from "@/lib/finance";
import type { SubscriptionItem } from "@/lib/queries";
import { CategoryBadge } from "./CategoryBadge";

interface DashboardPayload {
  summary: MonthlyDashboardSummary;
  dueSoonSubscriptions: SubscriptionItem[];
  activeMonthlyTotalCents: number;
  availableMonths: string[];
  hasAnyRecords?: boolean;
}

function useIsClient(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function formatMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split("-");
  return `${y} 年 ${Number(m)} 月`;
}

export function DashboardClient({
  initialData,
}: {
  initialData: DashboardPayload;
}) {
  const isClient = useIsClient();
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [selectedMonth, setSelectedMonth] = useState<string>(initialData.summary.month);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentMonth = getCurrentYearMonth();

  async function loadMonth(month: string) {
    setSelectedMonth(month);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard?month=${encodeURIComponent(month)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error("加载看板数据失败");
      }
      const next: DashboardPayload = await res.json();
      setData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载看板数据失败");
    } finally {
      setLoading(false);
    }
  }

  const { summary, dueSoonSubscriptions, activeMonthlyTotalCents, availableMonths } = data;
  const monthOptions = Array.from(new Set([selectedMonth, ...availableMonths])).sort((a, b) =>
    b.localeCompare(a),
  );
  const hasAnyTrendData = summary.monthlyTrend.some((m) => m.totalCents > 0);
  const dashboardEmpty = isDashboardEmpty({
    hasAnyRecords: data.hasAnyRecords,
    totalCents: summary.totalCents,
    previousMonthTotalCents: summary.previousMonthTotalCents,
    activeMonthlyTotalCents,
    dueSoonCount: dueSoonSubscriptions.length,
    monthlyTrend: summary.monthlyTrend,
  });

  const deltaCents = summary.totalCents - summary.previousMonthTotalCents;
  const deltaPct =
    summary.previousMonthTotalCents > 0
      ? Math.round((deltaCents / summary.previousMonthTotalCents) * 1000) / 10
      : null;

  const typeChartData = [
    {
      name: "购物记录",
      value: summary.typeBreakdown.purchaseCents,
      color: "#4f46e5",
    },
    {
      name: "当月订阅",
      value: summary.typeBreakdown.subscriptionCents,
      color: "#0d9488",
    },
  ].filter((item) => item.value > 0);

  return (
    <div className="space-y-6">
      {/* Header & Month Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            月度统计看板
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            查看指定月份的总支出、分类构成与近 12 个月消费趋势
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg shadow-2xs p-1">
            <button
              type="button"
              onClick={() => loadMonth(shiftYearMonth(selectedMonth, -1))}
              disabled={loading}
              aria-label="上个月"
              className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5 px-2">
              <Calendar className="w-4 h-4 text-slate-400" />
              <select
                aria-label="选择查看月份"
                value={selectedMonth}
                onChange={(e) => loadMonth(e.target.value)}
                disabled={loading}
                className="text-sm font-medium text-slate-800 bg-transparent focus:outline-none cursor-pointer"
              >
                {monthOptions.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabel(m)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => loadMonth(shiftYearMonth(selectedMonth, 1))}
              disabled={loading}
              aria-label="下个月"
              className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {selectedMonth !== currentMonth && (
              <button
                type="button"
                onClick={() => loadMonth(currentMonth)}
                disabled={loading}
                className="ml-1 px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 rounded-md"
              >
                回到本月
              </button>
            )}
          </div>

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
                  .map(
                    (s) =>
                      s.reminderKind === "trial" ? `${s.name}（试用即将结束 · ${s.trialEndDate}）` :
                      s.reminderKind === "expiry" ? `${s.name}（到期不续 · ${s.nextBillingDate}）` :
                      `${s.name}（${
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

      {/* KPI Cards */}
      <div className="grid grid-cols-4 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs">
          <div className="text-xs font-medium text-slate-500">
            {formatMonthLabel(summary.month)} 总支出
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.totalCents)}
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-xs">
            {deltaPct !== null ? (
              <>
                {deltaCents >= 0 ? (
                  <TrendingUp className="w-3.5 h-3.5 text-rose-500" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5 text-emerald-600" />
                )}
                <span className={deltaCents >= 0 ? "text-rose-600" : "text-emerald-600"}>
                  较上月 {deltaCents >= 0 ? "+" : ""}
                  {deltaPct}%
                </span>
                <span className="text-slate-400">
                  （上月 {formatCentsToYuan(summary.previousMonthTotalCents)}）
                </span>
              </>
            ) : (
              <span className="text-slate-400">上月暂无支出记录</span>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>当月购物支出</span>
            <ShoppingBag className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.purchaseTotalCents)}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            共 {summary.purchaseCount} 笔 · 占总支出{" "}
            <span className="font-medium text-slate-700">
              {summary.typeBreakdown.purchasePercentage}%
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>当月订阅支出（含预计）</span>
            <Repeat className="w-4 h-4 text-teal-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.subscriptionTotalCents)}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-xs tabular-nums">
            <span className="text-emerald-700">已付 {formatCentsToYuan(summary.subscriptionTotals.paid)}</span>
            <span className="text-amber-700">待确认 {formatCentsToYuan(summary.subscriptionTotals.pending)}</span>
            <span className="text-indigo-700">预计 {formatCentsToYuan(summary.subscriptionTotals.estimated)}</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            本期扣费 {summary.dueSubscriptionCount} 笔 · 占总支出{" "}
            <span className="font-medium text-slate-700">
              {summary.typeBreakdown.subscriptionPercentage}%
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs">
          <div className="text-xs font-medium text-slate-500">在用订阅每月合计（折算）</div>
          <div className="mt-2 text-2xl font-bold text-indigo-700 tabular-nums">
            {formatCentsToYuan(activeMonthlyTotalCents)}
            <span className="text-xs font-normal text-slate-500 ml-1">/ 月</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            按当前周期折算的月均预测值
          </div>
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
                记录你的第一笔日常购物或添加周期订阅后，这里会自动展示月度总支出、分类占比与近 12 个月消费趋势。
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
          <div className="grid grid-cols-2 gap-6">
            {/* Category Pie Chart */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">分类占比</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    汇总当月购物记录与应扣订阅的分类支出分布
                  </p>
                </div>
                <span className="text-xs font-medium text-slate-400">
                  {summary.categoryBreakdown.length} 个活跃分类
                </span>
              </div>

              {summary.categoryBreakdown.length === 0 ? (
                <div className="h-72 flex flex-col items-center justify-center gap-3 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
                  <span>{formatMonthLabel(summary.month)} 暂无分类支出</span>
                  <Link
                    href="/purchases?new=1"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-indigo-600 bg-indigo-50 hover:bg-indigo-100"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>记一笔购物</span>
                  </Link>
                </div>
              ) : (
            <div className="grid grid-cols-12 gap-4 items-center">
              <div className="col-span-6 h-72 min-w-0">
                {isClient ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={summary.categoryBreakdown}
                        dataKey="totalCents"
                        nameKey="categoryName"
                        cx="50%"
                        cy="50%"
                        innerRadius={56}
                        outerRadius={92}
                        paddingAngle={2}
                        isAnimationActive={false}
                      >
                        {summary.categoryBreakdown.map((entry) => (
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

              <div className="col-span-6 space-y-1.5">
                {summary.categoryBreakdown.map((item) => (
                  <div
                    key={item.categoryId}
                    className="flex items-center justify-between gap-2 text-sm py-1.5 border-b border-slate-100 last:border-0"
                  >
                    <CategoryBadge name={item.categoryName} color={item.color} />
                    <div className="text-right tabular-nums">
                      <div className="font-medium text-slate-800">
                        {formatCentsToYuan(item.totalCents)}
                      </div>
                      <div className="text-xs text-slate-400">{item.percentage}%</div>
                    </div>
                  </div>
                ))}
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
                对比一次性购物消费与周期性订阅扣费比例
              </p>
            </div>
          </div>

          {typeChartData.length === 0 ? (
            <div className="h-72 flex flex-col items-center justify-center gap-3 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
              <span>{formatMonthLabel(summary.month)} 暂无支出数据</span>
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
              <div className="col-span-6 h-72 min-w-0">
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

              <div className="col-span-6 space-y-4">
                <div className="p-4 rounded-lg bg-indigo-50/70 border border-indigo-100">
                  <div className="flex items-center justify-between text-xs text-indigo-700 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-indigo-600" />
                      购物记录
                    </span>
                    <span>{summary.typeBreakdown.purchasePercentage}%</span>
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
                    {formatCentsToYuan(summary.typeBreakdown.purchaseCents)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    共 {summary.purchaseCount} 笔消费
                  </div>
                </div>

                <div className="p-4 rounded-lg bg-teal-50/70 border border-teal-100">
                  <div className="flex items-center justify-between text-xs text-teal-700 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-teal-600" />
                      当月订阅支出（含预计）
                    </span>
                    <span>{summary.typeBreakdown.subscriptionPercentage}%</span>
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
                    {formatCentsToYuan(summary.typeBreakdown.subscriptionCents)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    本期扣费 {summary.dueSubscriptionCount} 笔订阅
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
        <h2 className="font-semibold text-slate-900">按服务商汇总</h2>
        <p className="mt-1 mb-3 text-xs text-slate-500">所选月份购物与应付订阅合计 · 前 10 名，不含未填写服务商的记录</p>
        {summary.providerBreakdown.length === 0 ? (
          <p className="py-4 text-sm text-slate-400">本月暂无服务商记录</p>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="text-xs text-slate-500"><tr><th>服务商</th><th className="text-right">合计（人民币）</th></tr></thead>
            <tbody>{summary.providerBreakdown.map(row => (
              <tr key={row.provider} className="border-b border-slate-100 last:border-0">
                <td className="py-2 break-all">{row.provider}</td>
                <td className="text-right tabular-nums">{formatCentsToYuan(row.totalCents)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>

      {/* 12-Month Trend Bar Chart */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">近 12 个月支出趋势</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              截止 {formatMonthLabel(summary.month)} 的逐月购物与订阅支出对比（单位：元）
            </p>
          </div>
        </div>

        {!hasAnyTrendData ? (
          <div className="h-80 flex flex-col items-center justify-center gap-3 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
            <span>近 12 个月暂无支出记录</span>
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
                data={summary.monthlyTrend.map((m) => ({
                  ...m,
                  purchaseYuan: Number((m.purchaseCents / 100).toFixed(2)),
                  subscriptionYuan: Number((m.subscriptionCents / 100).toFixed(2)),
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
                  labelFormatter={(label) => `月份：${String(label)}`}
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
                  radius={[0, 0, 0, 0]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="subscriptionYuan"
                  name="当月订阅"
                  stackId="spend"
                  fill="#0d9488"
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
