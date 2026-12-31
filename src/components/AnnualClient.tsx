"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
} from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from "recharts";
import { formatCentsToYuan, getTodayDateString, type MonthlyTrendPoint } from "@/lib/finance";
import type { AnnualPayload } from "@/lib/queries";
import type { ComparisonMetric } from "@/lib/stats";
import { CategoryBadge } from "./CategoryBadge";
import { useTheme } from "./ThemeProvider";

export type AnnualChartMode = "total" | "stack";

interface AnnualBarDatum {
  month: string;
  shortLabel: string;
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

export function findAnnualPeakMonth(
  monthlyTrend: ReadonlyArray<MonthlyTrendPoint>,
): MonthlyTrendPoint | null {
  let peak: MonthlyTrendPoint | null = null;
  for (const point of monthlyTrend) {
    if (point.totalCents <= 0) continue;
    if (!peak || point.totalCents > peak.totalCents) {
      peak = point;
    }
  }
  return peak;
}

export function formatAnnualMonthLabel(monthStr: string): string {
  const parts = monthStr.split("-");
  const m = Number(parts[1]);
  return Number.isInteger(m) && m >= 1 && m <= 12 ? `${m}月` : monthStr;
}

export function buildAnnualMonthDrilldownHref(month: string): string {
  const params = new URLSearchParams();
  params.set("month", month);
  return `/purchases?${params.toString()}`;
}

export function getAnnualYoyTone(
  metric: ComparisonMetric,
): "danger" | "positive" | "neutral" {
  if (metric.changePercent === null || metric.deltaCents === 0) return "neutral";
  return metric.deltaCents > 0 ? "danger" : "positive";
}

function yoyToneClass(tone: "danger" | "positive" | "neutral"): string {
  switch (tone) {
    case "danger":
      return "text-[var(--lp-danger-fg)]";
    case "positive":
      return "text-[var(--lp-positive-fg)]";
    default:
      return "text-[var(--lp-ink-secondary)]";
  }
}

function roundOneDecimal(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function AnnualChartTooltip({
  active,
  payload,
  year,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: AnnualBarDatum }>;
  year: number;
}) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) return null;

  return (
    <div className="lp-glass-overlay rounded-[12px] px-3 py-2.5 text-xs lp-tabular space-y-1.5 min-w-[164px]">
      <div className="font-semibold text-[var(--lp-ink-primary)]">
        {year} 年 {datum.shortLabel}
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-[var(--lp-ink-secondary)]">当月总支出</span>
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
      <div className="pt-1 border-t border-[var(--lp-hairline)] text-xs text-[var(--lp-accent-fg)] font-medium">
        点击柱子查看当月购物流水 →
      </div>
    </div>
  );
}

export function AnnualClient({
  initialData,
}: {
  initialData: AnnualPayload;
}) {
  const router = useRouter();
  const isClient = useIsClient();
  const { themeOption } = useTheme();
  const [data, setData] = useState<AnnualPayload>(initialData);
  const [selectedYear, setSelectedYear] = useState<number>(initialData.summary.year);
  const [chartMode, setChartMode] = useState<AnnualChartMode>("total");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentYear = Number(getTodayDateString().slice(0, 4));
  const yearOptions = Array.from(
    new Set([selectedYear, currentYear, ...data.availableYears]),
  ).sort((a, b) => b - a);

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
      if (typeof window !== "undefined") {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set("year", String(payload.summary.year));
        window.history.replaceState(null, "", nextUrl.pathname + nextUrl.search);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载年度汇总失败");
    } finally {
      setLoading(false);
    }
  }

  const { summary } = data;
  const hasTrendData = summary.monthlyTrend.some((m) => m.totalCents > 0);
  const yoy = summary.yearOverYear;
  const yoyTone = getAnnualYoyTone(yoy);
  const peakMonth = findAnnualPeakMonth(summary.monthlyTrend);

  const chartData: AnnualBarDatum[] = summary.monthlyTrend.map((m) => ({
    month: m.month,
    shortLabel: formatAnnualMonthLabel(m.month),
    purchaseCents: m.purchaseCents,
    subscriptionCents: m.subscriptionCents,
    totalCents: m.totalCents,
    purchaseYuan: Number((m.purchaseCents / 100).toFixed(2)),
    subscriptionYuan: Number((m.subscriptionCents / 100).toFixed(2)),
    totalYuan: Number((m.totalCents / 100).toFixed(2)),
  }));

  const purchaseShare = roundOneDecimal(summary.purchaseTotalCents, summary.totalCents);
  const subShare = roundOneDecimal(summary.subscriptionTotalCents, summary.totalCents);
  const maxCategoryPct = summary.categoryRanking[0]?.percentage ?? 0;

  function handleBarClick(index: number) {
    const datum = chartData[index];
    if (!datum) return;
    router.push(buildAnnualMonthDrilldownHref(datum.month));
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Header & Year Stepper */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 pt-1 pb-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h1 className="text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-[var(--lp-ink-primary)] m-0">
            {summary.year} 年度汇总
          </h1>
          {summary.isIncompleteYear && (
            <span className="inline-flex items-center h-[22px] px-2.5 rounded-full text-xs font-medium bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)]">
              未完整年份
            </span>
          )}
          <span className="text-[13px] text-[var(--lp-ink-secondary)] lp-tabular">
            {summary.from} 至 {summary.to}
          </span>
        </div>

        <div className="inline-flex items-center gap-1 bg-[var(--lp-surface)] border border-[var(--lp-glass-border)] p-1 rounded-[var(--lp-radius-md)] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
          <button
            type="button"
            onClick={() => void loadYear(selectedYear - 1)}
            disabled={loading || selectedYear <= 1970}
            aria-label="上一年"
            className="w-7 h-7 rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-secondary)] hover:bg-[var(--lp-canvas)] hover:text-[var(--lp-ink-primary)] inline-flex items-center justify-center transition-colors duration-150 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>

          <select
            aria-label="选择年份"
            value={selectedYear}
            onChange={(e) => void loadYear(Number(e.target.value))}
            disabled={loading}
            className="h-7 px-2 rounded-[var(--lp-radius-sm)] text-[13px] font-semibold text-[var(--lp-ink-primary)] bg-transparent hover:bg-[var(--lp-canvas)] focus:outline-none cursor-pointer lp-tabular"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadYear(selectedYear + 1)}
            disabled={loading || selectedYear >= 2100}
            aria-label="下一年"
            className="w-7 h-7 rounded-[var(--lp-radius-sm)] text-[var(--lp-ink-secondary)] hover:bg-[var(--lp-canvas)] hover:text-[var(--lp-ink-primary)] inline-flex items-center justify-center transition-colors duration-150 disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>

          {selectedYear !== currentYear && (
            <button
              type="button"
              onClick={() => void loadYear(currentYear)}
              disabled={loading}
              className="ml-1 h-7 px-2.5 rounded-[var(--lp-radius-sm)] text-xs font-semibold text-[var(--lp-accent-fg)] bg-[var(--lp-accent-soft)] hover:bg-[var(--lp-accent-soft-hover)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              回到今年
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="shrink-0 mt-3 rounded-[var(--lp-radius-md)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-4 py-2.5 text-xs font-medium"
        >
          {error}
        </div>
      )}

      {/* Layered Glass 4-Column Annual KPI Strip */}
      <section
        aria-label="年度核心支出指标"
        className={`shrink-0 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 py-2.5 transition-opacity duration-150 ${
          loading ? "opacity-60" : "opacity-100"
        }`}
      >
        {/* Col 1: Hero Total Annual Spend */}
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            全年总支出
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[28px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(summary.totalCents)}
            </span>
            {yoy.changePercent !== null && (
              <span className={`text-xs font-semibold lp-tabular ${yoyToneClass(yoyTone)}`}>
                {yoy.displayPercent} 同比
              </span>
            )}
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
            {yoy.changePercent !== null
              ? `${summary.year - 1} 年全年 ${formatCentsToYuan(summary.previousYearTotalCents)}`
              : `同比 —（${summary.year - 1} 年无记录）`}
          </span>
        </div>

        {/* Col 2: Annual Purchases */}
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            全年购物支出
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[26px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(summary.purchaseTotalCents)}
            </span>
            {summary.totalCents > 0 && (
              <span className="text-xs font-semibold text-[var(--lp-ink-secondary)] lp-tabular">
                占 {purchaseShare}%
              </span>
            )}
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
            共 {summary.purchaseCount} 笔购物记录
          </span>
        </div>

        {/* Col 3: Annual Subscriptions */}
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            订阅全年实付
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[26px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(summary.subscriptionPaidTotalCents)}
            </span>
            {summary.totalCents > 0 && (
              <span className="text-xs font-semibold text-[var(--lp-sub-accent)] lp-tabular">
                占 {subShare}%
              </span>
            )}
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
            含待确认 / 预计 {formatCentsToYuan(summary.subscriptionTotalCents)}
          </span>
        </div>

        {/* Col 4: Monthly Average */}
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            月均支出（按 12 个月）
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[26px] leading-[1.2] font-medium tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(Math.round(summary.totalCents / 12))}
            </span>
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)]">
            全年总支出 ÷ 12 个月
          </span>
        </div>
      </section>

      {/* Scrollable Annual Body inside Fixed Viewport Frame */}
      <div className="flex-1 min-h-0 lg:overflow-y-auto pt-3 space-y-4">
      {/* Full-Width Glass 12-Month Bar Chart */}
      <section aria-label="12 个月支出分布">
        <div className="lp-glass-card rounded-[var(--lp-radius-lg)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)] m-0">
                12 个月支出分布
              </h2>
              {peakMonth ? (
                <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
                  年度峰值{" "}
                  <strong className="font-semibold text-[var(--lp-accent-fg)]">
                    {formatAnnualMonthLabel(peakMonth.month)}
                  </strong>{" "}
                  · {formatCentsToYuan(peakMonth.totalCents)}
                </span>
              ) : (
                <span className="text-xs text-[var(--lp-ink-muted)]">暂无支出数据</span>
              )}
              {hasTrendData && (
                <span className="text-xs text-[var(--lp-ink-muted)]">
                  · 点击任意月份柱子可查看当月流水
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              {chartMode === "stack" && hasTrendData && (
                <div className="hidden sm:inline-flex items-center gap-3 text-xs text-[var(--lp-ink-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-[2px]"
                      style={{ background: themeOption.chartPrimary }}
                      aria-hidden="true"
                    />
                    购物
                  </span>
                  <span className="inline-flex items-center gap-1.5">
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
                aria-label="年度柱状图模式"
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

          {!hasTrendData ? (
            <div className="h-52 flex flex-col items-center justify-center gap-3 text-sm text-[var(--lp-ink-secondary)] rounded-[var(--lp-radius-md)] border border-dashed border-[var(--lp-hairline-strong)] bg-[var(--lp-canvas)]">
              <span>{summary.year} 年暂无支出记录</span>
              <Link
                href="/purchases?new=1"
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[var(--lp-radius-sm)] text-xs font-medium lp-btn-primary"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>记一笔购物</span>
              </Link>
            </div>
          ) : (
            <div className="h-56 w-full min-w-0">
              {isClient ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    margin={{ top: 10, right: 6, left: 6, bottom: 0 }}
                    barCategoryGap="22%"
                  >
                    <defs>
                      <linearGradient
                        id="lp-annual-peak-grad"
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
                      dataKey="shortLabel"
                      tick={{ fill: themeOption.chartAxisTick, fontSize: 12 }}
                      axisLine={false}
                      tickLine={false}
                      dy={6}
                    />
                    <Tooltip
                      cursor={{ fill: themeOption.chartCursor, radius: 6 }}
                      content={<AnnualChartTooltip year={summary.year} />}
                    />
                    {chartMode === "total" ? (
                      <Bar
                        dataKey="totalYuan"
                        radius={[6, 6, 4, 4]}
                        maxBarSize={48}
                        isAnimationActive={false}
                        className="cursor-pointer"
                        onClick={(_, index) => handleBarClick(index)}
                      >
                        {chartData.map((entry) => {
                          const isPeak = peakMonth?.month === entry.month;
                          return (
                            <Cell
                              key={entry.month}
                              fill={
                                isPeak
                                  ? "url(#lp-annual-peak-grad)"
                                  : entry.totalCents > 0
                                    ? themeOption.chartBarSoft
                                    : "var(--lp-surface-strong)"
                              }
                            />
                          );
                        })}
                      </Bar>
                    ) : (
                      <>
                        <Bar
                          dataKey="purchaseYuan"
                          name="购物支出"
                          stackId="annual"
                          maxBarSize={48}
                          isAnimationActive={false}
                          className="cursor-pointer"
                          onClick={(_, index) => handleBarClick(index)}
                        >
                          {chartData.map((entry) => {
                            const isPeak = peakMonth?.month === entry.month;
                            return (
                              <Cell
                                key={entry.month}
                                fill={
                                  isPeak
                                    ? "url(#lp-annual-peak-grad)"
                                    : themeOption.chartStackMuted
                                }
                              />
                            );
                          })}
                        </Bar>
                        <Bar
                          dataKey="subscriptionYuan"
                          name="订阅支出"
                          stackId="annual"
                          fill={themeOption.chartSubPrimary}
                          radius={[6, 6, 0, 0]}
                          maxBarSize={48}
                          isAnimationActive={false}
                          className="cursor-pointer"
                          onClick={(_, index) => handleBarClick(index)}
                        />
                      </>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-[var(--lp-ink-muted)]">
                  图表加载中…
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Two-Column Glass Ranking Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Category Ranking */}
        <section className="lp-glass-card rounded-[var(--lp-radius-lg)] p-5 space-y-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)] m-0">
              年度分类支出排名
            </h2>
            <span className="text-xs text-[var(--lp-ink-muted)]">
              购物 + 订阅合计
            </span>
          </div>

          {summary.categoryRanking.length === 0 ? (
            <p className="py-8 text-xs text-[var(--lp-ink-muted)] text-center">
              本年暂无分类消费记录
            </p>
          ) : (
            <div className="space-y-3.5">
              {summary.categoryRanking.map((item) => {
                const barWidth =
                  maxCategoryPct > 0
                    ? Math.max(4, Math.min(100, (item.percentage / maxCategoryPct) * 100))
                    : 0;
                return (
                  <div key={item.categoryId} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 text-xs font-semibold text-[var(--lp-ink-muted)] lp-tabular shrink-0">
                          #{item.rank}
                        </span>
                        <CategoryBadge
                          name={item.categoryName}
                          color={item.color}
                          className="bg-[var(--lp-canvas)]"
                        />
                      </div>
                      <div className="text-right lp-tabular shrink-0">
                        <span className="font-semibold text-[var(--lp-ink-primary)]">
                          {formatCentsToYuan(item.totalCents)}
                        </span>
                        <span className="text-xs text-[var(--lp-ink-muted)] ml-2">
                          {item.percentage}%
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 pl-8">
                      <div className="flex-1 h-1.5 rounded-full bg-[var(--lp-surface-strong)] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${barWidth}%`,
                            backgroundColor: item.color,
                          }}
                        />
                      </div>
                      <span className="text-xs text-[var(--lp-ink-muted)] lp-tabular shrink-0 whitespace-nowrap">
                        购 {formatCentsToYuan(item.purchaseCents)} · 订{" "}
                        {formatCentsToYuan(item.subscriptionCents)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Provider Top 20 */}
        <section className="lp-glass-card rounded-[var(--lp-radius-lg)] p-5 space-y-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)] m-0">
              服务商支出 Top 20
            </h2>
            <span className="text-xs text-[var(--lp-ink-muted)]">
              按实付降序 · 不含未填项
            </span>
          </div>

          {summary.providerRanking.length === 0 ? (
            <p className="py-8 text-xs text-[var(--lp-ink-muted)] text-center">
              本年暂无服务商消费记录
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-left border-collapse">
                <colgroup>
                  <col className="w-[56px]" />
                  <col />
                  <col className="w-[80px]" />
                  <col className="w-[136px]" />
                </colgroup>
                <thead>
                  <tr className="text-xs font-semibold text-[var(--lp-ink-muted)] border-b border-[var(--lp-hairline-strong)]">
                    <th className="py-2 pr-2 text-left align-middle whitespace-nowrap">排名</th>
                    <th className="py-2 pr-3 text-left align-middle whitespace-nowrap">服务商</th>
                    <th className="py-2 pr-3 text-right align-middle whitespace-nowrap">占比</th>
                    <th className="py-2 text-right align-middle whitespace-nowrap">实付合计</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.providerRanking.map((row) => (
                    <tr
                      key={row.provider}
                      className="h-10 border-b border-[var(--lp-hairline)] last:border-b-0 text-[13px]"
                    >
                      <td className="py-2 pr-2 text-left align-middle text-xs font-semibold text-[var(--lp-ink-muted)] lp-tabular whitespace-nowrap">
                        #{row.rank}
                      </td>
                      <td
                        title={row.provider}
                        className="py-2 pr-3 text-left align-middle font-medium text-[var(--lp-ink-primary)] truncate"
                      >
                        {row.provider}
                      </td>
                      <td className="py-2 pr-3 text-right align-middle text-xs text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap">
                        {row.percentage}%
                      </td>
                      <td className="py-2 text-right align-middle font-semibold text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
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

      {/* Bottom Borderless Top 10 Most Expensive Purchases Ledger */}
      <section className="pt-1 pb-2 space-y-3" aria-label="年度最贵 10 笔购物">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0">
              年度最贵 10 笔购物
            </h2>
            <span className="text-xs text-[var(--lp-ink-muted)]">
              {summary.year} 年单笔实付人民币金额最高的购物记录
            </span>
          </div>
          {summary.topPurchases.length > 0 && (
            <span className="text-xs text-[var(--lp-ink-muted)] lp-tabular">
              显示 Top {summary.topPurchases.length}
            </span>
          )}
        </div>

        {summary.topPurchases.length === 0 ? (
          <div className="lp-glass-table rounded-[var(--lp-radius-lg)] py-10 text-center text-xs text-[var(--lp-ink-muted)]">
            本年暂无购物记录
          </div>
        ) : (
          <div className="lp-glass-table rounded-[var(--lp-radius-lg)] w-full overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse">
              <colgroup>
                <col className="w-[64px]" />
                <col />
                <col className="w-[18%]" />
                <col className="w-[128px]" />
                <col className="w-[12%]" />
                <col className="w-[120px]" />
                <col className="w-[140px]" />
              </colgroup>
              <thead className="lp-glass-thead">
                <tr className="text-xs font-semibold text-[var(--lp-ink-muted)] tracking-[0.01em] border-b border-[var(--lp-hairline-strong)]">
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">排名</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">商品名称</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">服务商</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">分类</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">渠道</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">消费日期</th>
                  <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">实付金额</th>
                </tr>
              </thead>
              <tbody>
                {summary.topPurchases.map((item, idx) => (
                  <tr
                    key={item.id}
                    className="h-12 border-b border-[var(--lp-hairline)] last:border-b-0 hover:bg-[var(--lp-table-row-hover)] transition-colors duration-150 text-[13.5px]"
                  >
                    <td className="py-2.5 px-3 text-left align-middle text-xs font-semibold text-[var(--lp-ink-muted)] lp-tabular whitespace-nowrap">
                      #{idx + 1}
                    </td>
                    <td
                      title={item.name}
                      className="py-2.5 px-3 text-left align-middle font-medium text-[var(--lp-ink-primary)] truncate"
                    >
                      {item.name}
                    </td>
                    <td
                      title={item.provider || undefined}
                      className="py-2.5 px-3 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                    >
                      {item.provider || <span className="text-[var(--lp-ink-muted)]">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-left align-middle whitespace-nowrap">
                      <CategoryBadge name={item.categoryName} color={item.categoryColor} />
                    </td>
                    <td
                      title={item.channel || undefined}
                      className="py-2.5 px-3 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                    >
                      {item.channel || <span className="text-[var(--lp-ink-muted)]">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-left align-middle text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap">
                      {item.purchaseDate}
                    </td>
                    <td className="py-2.5 px-3 text-right align-middle font-semibold text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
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
    </div>
  );
}
