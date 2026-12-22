"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import {
  Award,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  Repeat,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCentsToYuan, getTodayDateString } from "@/lib/finance";
import type { AnnualPayload } from "@/lib/queries";
import { CategoryBadge } from "./CategoryBadge";

function useIsClient(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

export function AnnualClient({
  initialData,
}: {
  initialData: AnnualPayload;
}) {
  const isClient = useIsClient();
  const [data, setData] = useState<AnnualPayload>(initialData);
  const [selectedYear, setSelectedYear] = useState<number>(initialData.summary.year);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentYear = Number(getTodayDateString().slice(0, 4));
  const yearOptions = Array.from(new Set([selectedYear, currentYear, ...data.availableYears])).sort(
    (a, b) => b - a,
  );

  async function loadYear(year: number) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/annual?year=${year}`, { cache: "no-store" });
      const payload = (await res.json()) as AnnualPayload & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "加载年度汇总失败");
      }
      setData(payload);
      setSelectedYear(payload.summary.year);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载年度汇总失败");
    } finally {
      setLoading(false);
    }
  }

  const { summary } = data;
  const hasTrendData = summary.monthlyTrend.some((m) => m.totalCents > 0);
  const yoy = summary.yearOverYear;

  return (
    <div className="space-y-6">
      {/* Header & Year Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {summary.year} 年度汇总
            </h1>
            {summary.isIncompleteYear && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
                未完整年份
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500 mt-1">
            {summary.from} 至 {summary.to} 全年消费结构、排名与大额购物明细
          </p>
        </div>

        <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg shadow-2xs p-1">
          <button
            type="button"
            onClick={() => void loadYear(selectedYear - 1)}
            disabled={loading || selectedYear <= 1970}
            aria-label="上一年"
            className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-1.5 px-2">
            <Calendar className="w-4 h-4 text-slate-400" />
            <select
              aria-label="选择年份"
              value={selectedYear}
              onChange={(e) => void loadYear(Number(e.target.value))}
              disabled={loading}
              className="text-sm font-medium text-slate-800 bg-transparent focus:outline-none cursor-pointer"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y} 年
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void loadYear(selectedYear + 1)}
            disabled={loading || selectedYear >= 2100}
            aria-label="下一年"
            className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {selectedYear !== currentYear && (
            <button
              type="button"
              onClick={() => void loadYear(currentYear)}
              disabled={loading}
              className="ml-1 px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 rounded-md"
            >
              回到今年
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="text-xs font-medium text-slate-500">全年总支出</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.totalCents)}
          </div>
          <div className="flex items-center gap-1.5 text-xs tabular-nums">
            {yoy.changePercent !== null ? (
              <>
                {yoy.deltaCents >= 0 ? (
                  <TrendingUp className="w-3.5 h-3.5 text-rose-500" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5 text-emerald-600" />
                )}
                <span className={yoy.deltaCents >= 0 ? "text-rose-600" : "text-emerald-600"}>
                  同比 {yoy.displayPercent}
                </span>
                <span className="text-slate-400">
                  （{summary.year - 1} 年 {formatCentsToYuan(summary.previousYearTotalCents)}）
                </span>
              </>
            ) : (
              <span className="text-slate-400">同比 —（{summary.year - 1} 年无记录）</span>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>全年购物支出</span>
            <ShoppingBag className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatCentsToYuan(summary.purchaseTotalCents)}
          </div>
          <div className="text-xs text-slate-500">共 {summary.purchaseCount} 笔购物记录</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>订阅全年实付合计</span>
            <Repeat className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-2xl font-bold text-teal-700 tabular-nums">
            {formatCentsToYuan(summary.subscriptionPaidTotalCents)}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            含待确认/预计总计 {formatCentsToYuan(summary.subscriptionTotalCents)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-2">
          <div className="text-xs font-medium text-slate-500">月均支出（按 12 个月）</div>
          <div className="text-2xl font-bold text-indigo-700 tabular-nums">
            {formatCentsToYuan(Math.round(summary.totalCents / 12))}
          </div>
          <div className="text-xs text-slate-500">全年总支出 ÷ 12 个月</div>
        </div>
      </div>

      {/* 12-Month Bar Chart */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {summary.year} 年逐月支出柱状图
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              1 月至 12 月购物记录与订阅支出分布（单位：元）
            </p>
          </div>
        </div>

        {!hasTrendData ? (
          <div className="h-72 flex flex-col items-center justify-center gap-3 text-sm text-slate-400 border border-dashed border-slate-200 rounded-lg">
            <span>{summary.year} 年暂无支出记录</span>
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
                    labelFormatter={(label) => `${summary.year} 年 ${String(label)}`}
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
                    stackId="annual"
                    fill="#4f46e5"
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="subscriptionYuan"
                    name="订阅支出"
                    stackId="annual"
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

      {/* Category & Provider Rankings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">分类支出排名</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              汇总全年购物与订阅支出，按金额降序排列
            </p>
          </div>

          {summary.categoryRanking.length === 0 ? (
            <p className="py-6 text-sm text-slate-400 text-center">本年暂无分类消费记录</p>
          ) : (
            <div className="space-y-3">
              {summary.categoryRanking.map((item) => (
                <div key={item.categoryId} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-5 text-xs font-semibold text-slate-400 tabular-nums">
                        #{item.rank}
                      </span>
                      <CategoryBadge name={item.categoryName} color={item.color} />
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <span className="font-semibold text-slate-900">
                        {formatCentsToYuan(item.totalCents)}
                      </span>
                      <span className="text-xs text-slate-400 ml-2">{item.percentage}%</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 pl-7">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, item.percentage)}%`,
                          backgroundColor: item.color,
                        }}
                      />
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      购 {formatCentsToYuan(item.purchaseCents)} · 订{" "}
                      {formatCentsToYuan(item.subscriptionCents)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">服务商支出排名</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              全年购物与订阅按服务商合计 · 前 20 名（不含未填写服务商的记录）
            </p>
          </div>

          {summary.providerRanking.length === 0 ? (
            <p className="py-6 text-sm text-slate-400 text-center">本年暂无服务商消费记录</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-2 pr-2 font-medium w-10">排名</th>
                    <th className="py-2 pr-3 font-medium">服务商</th>
                    <th className="py-2 pr-3 font-medium text-right">占比</th>
                    <th className="py-2 font-medium text-right">合计</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.providerRanking.map((row) => (
                    <tr key={row.provider}>
                      <td className="py-2.5 pr-2 text-xs font-semibold text-slate-400 tabular-nums">
                        #{row.rank}
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-slate-800 break-all">
                        {row.provider}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-xs text-slate-500 tabular-nums">
                        {row.percentage}%
                      </td>
                      <td className="py-2.5 text-right font-semibold text-slate-900 tabular-nums">
                        {formatCentsToYuan(row.totalCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Top 10 Most Expensive Purchases */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-4">
        <div className="flex items-center gap-2">
          <Award className="w-4 h-4 text-amber-500" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">最贵的 10 笔购物</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {summary.year} 年单笔实付人民币金额最高的购物记录
            </p>
          </div>
        </div>

        {summary.topPurchases.length === 0 ? (
          <p className="py-6 text-sm text-slate-400 text-center">本年暂无购物记录</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-y border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-medium w-14">排名</th>
                  <th className="py-2.5 px-3 font-medium">商品名称</th>
                  <th className="py-2.5 px-3 font-medium">分类</th>
                  <th className="py-2.5 px-3 font-medium">消费日期</th>
                  <th className="py-2.5 px-3 font-medium">服务商 / 渠道</th>
                  <th className="py-2.5 px-3 font-medium text-right">实付金额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.topPurchases.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 text-xs font-semibold text-slate-400 tabular-nums">
                      #{idx + 1}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-900">{item.name}</td>
                    <td className="py-3 px-3">
                      <CategoryBadge name={item.categoryName} color={item.categoryColor} />
                    </td>
                    <td className="py-3 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                      {item.purchaseDate}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-500">
                      {[item.provider, item.channel].filter(Boolean).join(" · ") || "—"}
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCentsToYuan(item.amountCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
