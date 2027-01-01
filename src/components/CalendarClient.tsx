"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  SkipForward,
} from "lucide-react";
import type { Charge } from "@/db/schema";
import {
  cycleLabel,
  formatCentsToYuan,
  formatOriginalAmount,
  type BillingCycle,
  type SubscriptionStatus,
} from "@/lib/finance";
import { CategoryBadge } from "./CategoryBadge";
import { FloatingDrawer } from "./ui/FloatingDrawer";

export type CalendarEventStatus = "paid" | "pending" | "estimated";

export interface CalendarEventItem {
  key: string;
  chargeId: number | null;
  subscriptionId: number;
  subName: string;
  provider: string;
  paymentMethod: string;
  categoryName: string;
  categoryColor: string;
  billingCycle: BillingCycle;
  intervalMonths: number;
  autoRenew: boolean;
  subStatus: SubscriptionStatus;
  nextBillingDate: string;
  monthlyEquivalentCents: number;
  dueDate: string;
  status: CalendarEventStatus;
  amountCents: number;
  currency: string;
  originalAmountCents: number;
  note: string;
}

export interface CalendarHealthSegments {
  paidPct: number;
  pendingPct: number;
  estimatedPct: number;
}

export type CalendarGridCell =
  | { kind: "empty"; key: string }
  | { kind: "day"; key: string; day: number; date: string };

const WEEKDAY_HEADERS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;

export const CALENDAR_STATUS_LABELS: Record<CalendarEventStatus, string> = {
  paid: "已付",
  pending: "待确认",
  estimated: "预计",
};

const CHARGE_STATUS_LABELS: Record<Charge["status"], string> = {
  paid: "已付",
  pending: "待确认",
  skipped: "跳过",
};

export function eventPillClass(status: CalendarEventStatus): string {
  switch (status) {
    case "paid":
      return "bg-[var(--lp-cal-paid-bg)] hover:bg-[var(--lp-cal-paid-bg-hover)] text-[var(--lp-cal-paid-fg)] border border-[color:var(--lp-cal-paid-border)] border-l-[3px] border-l-[color:var(--lp-cal-paid-bar)]";
    case "pending":
      return "bg-[var(--lp-cal-pending-bg)] hover:bg-[var(--lp-cal-pending-bg-hover)] text-[var(--lp-cal-pending-fg)] border border-[color:var(--lp-cal-pending-border)] border-l-[3px] border-l-[color:var(--lp-cal-pending-bar)]";
    case "estimated":
      return "bg-[var(--lp-cal-estimated-bg)] hover:bg-[var(--lp-cal-estimated-bg-hover)] text-[var(--lp-cal-estimated-fg)] border border-[color:var(--lp-cal-estimated-border)] border-l-[3px] border-l-[color:var(--lp-cal-estimated-bar)]";
  }
}

export function eventDotClass(status: CalendarEventStatus): string {
  switch (status) {
    case "paid":
      return "bg-[var(--lp-cal-paid-bar)]";
    case "pending":
      return "bg-[var(--lp-cal-pending-bar)]";
    case "estimated":
      return "bg-[var(--lp-cal-estimated-bar)]";
  }
}

export function statusBadgeClass(status: CalendarEventStatus | Charge["status"]): string {
  switch (status) {
    case "paid":
      return "bg-[var(--lp-cal-paid-bg)] text-[var(--lp-cal-paid-fg)] border border-[color:var(--lp-cal-paid-border)]";
    case "pending":
      return "bg-[var(--lp-cal-pending-bg)] text-[var(--lp-cal-pending-fg)] border border-[color:var(--lp-cal-pending-border)]";
    case "estimated":
      return "bg-[var(--lp-cal-estimated-bg)] text-[var(--lp-cal-estimated-fg)] border border-[color:var(--lp-cal-estimated-border)]";
    default:
      return "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)] border border-[color:var(--lp-hairline-strong)]";
  }
}

export function computeCalendarHealthSegments(
  totals: Record<CalendarEventStatus, number>,
  total: number,
): CalendarHealthSegments {
  if (total <= 0) {
    return { paidPct: 0, pendingPct: 0, estimatedPct: 0 };
  }
  const paidPct = Math.min(100, Math.round((totals.paid / total) * 1000) / 10);
  const pendingPct = Math.min(
    Math.max(0, 100 - paidPct),
    Math.round((totals.pending / total) * 1000) / 10,
  );
  const estimatedPct = Math.min(
    Math.max(0, 100 - paidPct - pendingPct),
    Math.round((totals.estimated / total) * 1000) / 10,
  );
  return { paidPct, pendingPct, estimatedPct };
}

export function buildCalendarGridCells(params: {
  month: string;
  daysInMonth: number;
  offset: number;
}): CalendarGridCell[] {
  const { month, daysInMonth, offset } = params;
  const totalCells = Math.ceil((offset + daysInMonth) / 7) * 7;
  const cells: CalendarGridCell[] = [];
  for (let index = 0; index < totalCells; index += 1) {
    const day = index - offset + 1;
    if (day < 1 || day > daysInMonth) {
      cells.push({ kind: "empty", key: `empty-${index}` });
    } else {
      const date = `${month}-${String(day).padStart(2, "0")}`;
      cells.push({ kind: "day", key: date, day, date });
    }
  }
  return cells;
}

export function formatCalendarPillAmount(cents: number): string {
  return formatCentsToYuan(cents, { trimTrailingZeros: true });
}

export function CalendarClient({
  month,
  year,
  monthNumber,
  daysInMonth,
  offset,
  today,
  prevMonth,
  nextMonth,
  events,
  totals,
  total,
}: {
  month: string;
  year: number;
  monthNumber: number;
  daysInMonth: number;
  offset: number;
  today: string;
  prevMonth: string;
  nextMonth: string;
  events: CalendarEventItem[];
  totals: Record<CalendarEventStatus, number>;
  total: number;
}) {
  const router = useRouter();
  const [selectedEvent, setSelectedEvent] = useState<CalendarEventItem | null>(null);
  const [chargeRows, setChargeRows] = useState<Charge[] | null>(null);
  const [loadingCharges, setLoadingCharges] = useState(false);
  const [chargesError, setChargesError] = useState<string | null>(null);
  const [updatingChargeId, setUpdatingChargeId] = useState<number | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const isCurrentMonth = month === today.slice(0, 7);
  const healthSegments = computeCalendarHealthSegments(totals, total);
  const gridCells = useMemo(
    () => buildCalendarGridCells({ month, daysInMonth, offset }),
    [month, daysInMonth, offset],
  );
  const weekRowCount = Math.max(1, Math.ceil(gridCells.length / 7));

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const ev of events) {
      const list = map.get(ev.dueDate);
      if (list) list.push(ev);
      else map.set(ev.dueDate, [ev]);
    }
    return map;
  }, [events]);

  const counts = useMemo(() => {
    const acc: Record<CalendarEventStatus, number> = { paid: 0, pending: 0, estimated: 0 };
    for (const ev of events) {
      acc[ev.status] += 1;
    }
    return acc;
  }, [events]);

  // Keep selected event synchronized with fresh server props after router.refresh()
  const liveSelectedEvent = useMemo(() => {
    if (!selectedEvent) return null;
    return events.find((e) => e.key === selectedEvent.key) ?? selectedEvent;
  }, [events, selectedEvent]);

  useEffect(() => {
    if (!selectedEvent) return;

    const controller = new AbortController();

    fetch(`/api/subscriptions/${selectedEvent.subscriptionId}/charges`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error ?? "加载扣款历史失败");
        }
        return (await res.json()) as Charge[];
      })
      .then((rows) => {
        if (!controller.signal.aborted) {
          setChargeRows(rows);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setChargesError(err instanceof Error ? err.message : "加载扣款历史失败");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingCharges(false);
        }
      });

    return () => controller.abort();
  }, [selectedEvent]);

  const activePeriodCharge = useMemo(() => {
    if (!liveSelectedEvent || !chargeRows) return null;
    if (liveSelectedEvent.chargeId !== null) {
      const byId = chargeRows.find((c) => c.id === liveSelectedEvent.chargeId);
      if (byId) return byId;
    }
    return chargeRows.find((c) => c.dueDate === liveSelectedEvent.dueDate) ?? null;
  }, [liveSelectedEvent, chargeRows]);

  async function handleUpdateChargeStatus(charge: Charge, nextStatus: Charge["status"]) {
    setUpdatingChargeId(charge.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/subscriptions/${charge.subscriptionId}/charges`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: charge.id,
          status: nextStatus,
        }),
      });
      const payload = (await res.json()) as Charge & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "更新扣款状态失败");
      }
      setChargeRows((prev) =>
        prev ? prev.map((row) => (row.id === payload.id ? payload : row)) : prev,
      );
      setActionNotice(
        `已将 ${charge.dueDate} 扣款更新为「${CHARGE_STATUS_LABELS[nextStatus]}」`,
      );
      router.refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "更新扣款状态失败");
    } finally {
      setUpdatingChargeId(null);
    }
  }

  function handleOpenEvent(ev: CalendarEventItem) {
    setChargeRows(null);
    setChargesError(null);
    setLoadingCharges(true);
    setActionNotice(null);
    setActionError(null);
    setSelectedEvent(ev);
  }

  function handleCloseDrawer() {
    setSelectedEvent(null);
    setChargeRows(null);
    setChargesError(null);
    setLoadingCharges(false);
    setActionNotice(null);
    setActionError(null);
  }

  const displayedStatus: CalendarEventStatus | Charge["status"] =
    activePeriodCharge?.status ?? liveSelectedEvent?.status ?? "estimated";
  const displayedAmountCents =
    activePeriodCharge?.amountCents ?? liveSelectedEvent?.amountCents ?? 0;
  const displayedCurrency =
    activePeriodCharge?.currency ?? liveSelectedEvent?.currency ?? "CNY";
  const displayedOrigCents =
    activePeriodCharge?.originalAmountCents ?? liveSelectedEvent?.originalAmountCents ?? 0;

  return (
    <section className="flex-1 min-h-0 flex flex-col gap-3.5">
      {/* Header & Lightweight Month Stepper */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 pt-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-[18px] leading-[26px] font-semibold tracking-[-0.015em] text-[var(--lp-ink-primary)] m-0">
            续费日历
          </h1>
          <p className="text-[13px] text-[var(--lp-ink-secondary)]">
            点击任意扣款胶囊，可展开右侧核销抽屉快速切换扣款状态
          </p>
        </div>

        <nav
          aria-label="切换月份"
          className="inline-flex items-center gap-1.5"
        >
          <Link
            href={`/calendar?month=${prevMonth}`}
            className="h-8 px-2.5 rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] border border-[var(--lp-glass-border)] text-[12.5px] font-medium text-[var(--lp-ink-primary)] inline-flex items-center gap-1 transition-colors duration-150"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>上月</span>
          </Link>

          <strong className="px-2.5 text-[14px] font-semibold text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
            {year} 年 {monthNumber} 月
          </strong>

          <Link
            href={`/calendar?month=${nextMonth}`}
            className="h-8 px-2.5 rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] border border-[var(--lp-glass-border)] text-[12.5px] font-medium text-[var(--lp-ink-primary)] inline-flex items-center gap-1 transition-colors duration-150"
          >
            <span>下月</span>
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>

          <Link
            href="/calendar"
            aria-current={isCurrentMonth ? "page" : undefined}
            className={`ml-1 h-8 px-3 rounded-[var(--lp-radius-sm)] border text-[12.5px] font-medium inline-flex items-center transition-colors duration-150 ${
              isCurrentMonth
                ? "bg-[var(--lp-accent-soft)] border-[var(--lp-accent)]/20 text-[var(--lp-accent-fg)] font-semibold"
                : "bg-[var(--lp-surface)] border-[var(--lp-glass-border)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)]"
            }`}
          >
            本月
          </Link>
        </nav>
      </div>

      {/* Top Monthly Charge Health Surface */}
      <div className="lp-glass-card shrink-0 rounded-[var(--lp-radius-lg)] px-[18px] py-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)]">
              当月扣款进度
            </span>
            <span className="text-xs text-[var(--lp-ink-muted)] lp-tabular">
              {events.length > 0 ? `共 ${events.length} 笔续费事件` : "本月暂无计划扣款"}
            </span>
          </div>
          <div className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
            当月合计{" "}
            <strong className="text-[14px] font-semibold text-[var(--lp-ink-primary)] ml-1">
              {formatCentsToYuan(total)}
            </strong>
          </div>
        </div>

        {/* 8px Three-Color Health Stack */}
        <div
          className="h-2 w-full rounded-full overflow-hidden bg-[var(--lp-surface-strong)] flex gap-0.5"
          role="img"
          aria-label={`当月扣款健康条：已付 ${healthSegments.paidPct}%，待确认 ${healthSegments.pendingPct}%，预计 ${healthSegments.estimatedPct}%`}
        >
          {healthSegments.paidPct > 0 && (
            <div
              data-progress-status="paid"
              className="h-full bg-[var(--lp-cal-paid-bar)] transition-[width] duration-200"
              style={{ width: `${healthSegments.paidPct}%` }}
            />
          )}
          {healthSegments.pendingPct > 0 && (
            <div
              data-progress-status="pending"
              className="h-full bg-[var(--lp-cal-pending-bar)] transition-[width] duration-200"
              style={{ width: `${healthSegments.pendingPct}%` }}
            />
          )}
          {healthSegments.estimatedPct > 0 && (
            <div
              data-progress-status="estimated"
              className="h-full bg-[var(--lp-cal-estimated-bar)] transition-[width] duration-200"
              style={{ width: `${healthSegments.estimatedPct}%` }}
            />
          )}
        </div>

        {/* Three-State Breakdown Legend */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[12.5px] lp-tabular">
          <span className="inline-flex items-center gap-2 text-[var(--lp-ink-secondary)]">
            <span
              data-legend-status="paid"
              className="w-2 h-2 rounded-[2px] bg-[var(--lp-cal-paid-bar)] shrink-0"
              aria-hidden="true"
            />
            <span>已付</span>
            <strong className="font-semibold text-[var(--lp-ink-primary)]">
              {formatCentsToYuan(totals.paid)}
            </strong>
            <span className="text-xs text-[var(--lp-ink-muted)]">({counts.paid} 笔)</span>
          </span>

          <span className="inline-flex items-center gap-2 text-[var(--lp-ink-secondary)]">
            <span
              data-legend-status="pending"
              className="w-2 h-2 rounded-[2px] bg-[var(--lp-cal-pending-bar)] shrink-0"
              aria-hidden="true"
            />
            <span>待确认</span>
            <strong className="font-semibold text-[var(--lp-ink-primary)]">
              {formatCentsToYuan(totals.pending)}
            </strong>
            <span className="text-xs text-[var(--lp-ink-muted)]">({counts.pending} 笔)</span>
          </span>

          <span className="inline-flex items-center gap-2 text-[var(--lp-ink-secondary)]">
            <span
              data-legend-status="estimated"
              className="w-2 h-2 rounded-[2px] bg-[var(--lp-cal-estimated-bar)] shrink-0"
              aria-hidden="true"
            />
            <span>预计</span>
            <strong className="font-semibold text-[var(--lp-ink-primary)]">
              {formatCentsToYuan(totals.estimated)}
            </strong>
            <span className="text-xs text-[var(--lp-ink-muted)]">({counts.estimated} 笔)</span>
          </span>
        </div>
      </div>

      {/* Hairline 7-Column Frosted Glass Calendar Grid (Equal-Height Viewport Fill) */}
      <div className="flex-1 min-h-0 w-full overflow-x-auto flex flex-col">
        <div
          data-calendar-grid="full-height"
          className="lp-glass-table flex-1 min-h-0 min-w-[700px] flex flex-col rounded-[var(--lp-radius-lg)] overflow-hidden"
        >
          <div className="grid grid-cols-7 shrink-0">
            {WEEKDAY_HEADERS.map((dayLabel, idx) => (
              <div
                key={dayLabel}
                className={`lp-glass-thead py-2 px-2 text-center text-xs font-semibold text-[var(--lp-ink-muted)] border-b border-[var(--lp-hairline-strong)] ${
                  idx < 6 ? "border-r border-[var(--lp-hairline)]" : ""
                }`}
              >
                {dayLabel}
              </div>
            ))}
          </div>

          <div
            className="flex-1 min-h-0 grid grid-cols-7"
            style={{ gridTemplateRows: `repeat(${weekRowCount}, minmax(0, 1fr))` }}
          >
            {gridCells.map((cell, idx) => {
              const isLastCol = idx % 7 === 6;
              const isLastRow = idx >= (weekRowCount - 1) * 7;
              const borderClasses = `${isLastCol ? "" : "border-r border-[var(--lp-hairline)]"} ${
                isLastRow ? "" : "border-b border-[var(--lp-hairline)]"
              }`;

              if (cell.kind === "empty") {
                return (
                  <div
                    key={cell.key}
                    className={`min-h-[76px] lg:min-h-0 bg-[var(--lp-calendar-empty)] ${borderClasses}`}
                    aria-hidden="true"
                  />
                );
              }

              const dayEvents = eventsByDate.get(cell.date) ?? [];
              const isToday = cell.date === today;

              return (
                <div
                  key={cell.key}
                  className={`min-h-[76px] min-w-0 lg:min-h-0 p-1.5 xl:p-2 bg-transparent ${borderClasses} flex flex-col gap-1 overflow-hidden`}
                >
                  <time
                    dateTime={cell.date}
                    className={`w-6 h-6 inline-flex items-center justify-center rounded-full text-xs lp-tabular shrink-0 ${
                      isToday
                        ? "bg-[var(--lp-accent)] text-[var(--lp-ink-on-accent)] font-semibold"
                        : "font-medium text-[var(--lp-ink-secondary)]"
                    }`}
                  >
                    {cell.day}
                  </time>

                  {dayEvents.length > 0 && (
                    <div className="flex-1 min-h-0 min-w-0 overflow-y-auto space-y-1">
                      {dayEvents.map((ev) => {
                        const label = `${ev.subName} · ${CALENDAR_STATUS_LABELS[ev.status]} ${formatCentsToYuan(ev.amountCents)}`;
                        return (
                          <button
                            key={ev.key}
                            type="button"
                            data-event-status={ev.status}
                            title={label}
                            aria-label={label}
                            onClick={() => handleOpenEvent(ev)}
                            className={`w-full min-w-0 overflow-hidden text-left pl-1.5 pr-2 py-[3px] leading-4 rounded-[var(--lp-radius-xs)] text-xs font-medium flex items-center justify-between gap-1.5 transition-colors duration-150 cursor-pointer ${eventPillClass(ev.status)}`}
                          >
                            <span className="min-w-0 flex items-center gap-1.5">
                              <span
                                aria-hidden="true"
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${eventDotClass(ev.status)}`}
                              />
                              <span title={ev.subName} className="min-w-0 truncate">
                                {ev.subName}
                              </span>
                            </span>
                            <span className="shrink-0 whitespace-nowrap lp-tabular font-semibold">
                              {formatCalendarPillAmount(ev.amountCents)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Floating Drawer for Period Details & One-Click Charge Reconciliation */}
      <FloatingDrawer
        open={Boolean(liveSelectedEvent)}
        onClose={handleCloseDrawer}
        title={liveSelectedEvent?.subName ?? "订阅扣款核销"}
        subtitle={
          liveSelectedEvent
            ? [
                liveSelectedEvent.provider || "未填服务商",
                liveSelectedEvent.paymentMethod || "未填支付方式",
              ].join(" · ")
            : undefined
        }
        width={420}
        footer={
          <div className="w-full flex items-center justify-between gap-3">
            <Link
              href="/subscriptions"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--lp-accent-fg)] hover:underline"
            >
              <span>前往订阅管理</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={handleCloseDrawer}
              className="h-8 px-3.5 rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] text-[13px] font-medium text-[var(--lp-ink-primary)] transition-colors duration-150 cursor-pointer"
            >
              关闭
            </button>
          </div>
        }
      >
        {liveSelectedEvent && (
          <div className="space-y-4">
            {/* Period Amount Summary Block */}
            <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-surface)] p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--lp-ink-muted)] lp-tabular">
                  {liveSelectedEvent.dueDate} 当期扣款（
                  {cycleLabel(
                    liveSelectedEvent.billingCycle,
                    liveSelectedEvent.intervalMonths,
                  )}
                  ）
                </div>
                <div className="mt-1 text-[24px] leading-[30px] font-semibold tracking-[-0.02em] text-[var(--lp-ink-primary)] lp-tabular">
                  {formatCentsToYuan(displayedAmountCents)}
                </div>
                {displayedCurrency !== "CNY" && displayedOrigCents > 0 && (
                  <div className="mt-0.5 text-xs text-[var(--lp-ink-muted)] lp-tabular">
                    原币 {displayedCurrency}{" "}
                    {formatOriginalAmount(displayedOrigCents, displayedCurrency)}
                  </div>
                )}
              </div>

              <span
                data-drawer-status={displayedStatus}
                className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 ${statusBadgeClass(displayedStatus)}`}
              >
                {displayedStatus !== "skipped" && (
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${eventDotClass(displayedStatus)}`}
                  />
                )}
                <span>
                  {displayedStatus === "estimated"
                    ? "预计"
                    : CHARGE_STATUS_LABELS[displayedStatus]}
                </span>
              </span>
            </div>

            {/* 2x2 Subscription Metadata Grid */}
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              <div className="min-w-0">
                <div className="text-xs text-[var(--lp-ink-muted)] mb-1">消费分类</div>
                <CategoryBadge
                  name={liveSelectedEvent.categoryName}
                  color={liveSelectedEvent.categoryColor}
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[var(--lp-ink-muted)] mb-1">扣费周期</div>
                <div className="text-[13px] font-medium text-[var(--lp-ink-primary)]">
                  {cycleLabel(
                    liveSelectedEvent.billingCycle,
                    liveSelectedEvent.intervalMonths,
                  )}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[var(--lp-ink-muted)] mb-1">续费方式</div>
                <div className="text-[13px] font-medium text-[var(--lp-ink-primary)]">
                  {liveSelectedEvent.autoRenew ? "自动续费" : "到期不续"}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[var(--lp-ink-muted)] mb-1">折合月均</div>
                <div className="text-[13px] font-medium text-[var(--lp-ink-primary)] lp-tabular">
                  {formatCentsToYuan(liveSelectedEvent.monthlyEquivalentCents)} / 月
                </div>
              </div>
            </div>

            {/* Action Feedback Banners */}
            {actionError && (
              <div
                role="alert"
                className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3 py-2 text-xs font-medium"
              >
                {actionError}
              </div>
            )}
            {actionNotice && (
              <div
                role="status"
                className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] px-3 py-2 text-xs font-medium"
              >
                {actionNotice}
              </div>
            )}

            {/* Quick Reconciliation Actions for This Period */}
            {activePeriodCharge ? (
              <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-surface)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--lp-ink-primary)]">
                    本期快速核销
                  </span>
                  <span className="text-xs text-[var(--lp-ink-muted)] lp-tabular">
                    {activePeriodCharge.dueDate}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {activePeriodCharge.status !== "paid" && (
                    <button
                      type="button"
                      disabled={updatingChargeId === activePeriodCharge.id}
                      onClick={() => void handleUpdateChargeStatus(activePeriodCharge, "paid")}
                      className="h-8 px-3 rounded-[var(--lp-radius-sm)] lp-btn-primary text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>确认已付</span>
                    </button>
                  )}
                  {activePeriodCharge.status !== "pending" && (
                    <button
                      type="button"
                      disabled={updatingChargeId === activePeriodCharge.id}
                      onClick={() =>
                        void handleUpdateChargeStatus(activePeriodCharge, "pending")
                      }
                      className="h-8 px-3 rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-primary)] border border-[var(--lp-hairline-strong)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>改为待确认</span>
                    </button>
                  )}
                  {activePeriodCharge.status !== "skipped" && (
                    <button
                      type="button"
                      disabled={updatingChargeId === activePeriodCharge.id}
                      onClick={() =>
                        void handleUpdateChargeStatus(activePeriodCharge, "skipped")
                      }
                      className="h-8 px-3 rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] hover:bg-[var(--lp-surface-hover)] text-[var(--lp-ink-secondary)] border border-[var(--lp-hairline-strong)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                    >
                      <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>跳过本期</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              !loadingCharges &&
              liveSelectedEvent.status === "estimated" && (
                <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-surface)] px-3.5 py-3 text-xs text-[var(--lp-ink-secondary)] flex items-start gap-2.5 leading-relaxed">
                  <CalendarIcon
                    className="w-4 h-4 text-[var(--lp-cal-estimated-bar)] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    该期（{liveSelectedEvent.dueDate}）为未来预计扣款，到期当日系统将自动生成待确认账单。您可以在下方查看并核销该订阅的历史账单。
                  </span>
                </div>
              )
            )}

            {/* Full Charge History Reconciliation List */}
            <div className="pt-1">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-[13px] font-semibold text-[var(--lp-ink-primary)] m-0">
                  扣款历史与逐笔核销
                </h3>
                {chargeRows && (
                  <span className="text-xs text-[var(--lp-ink-muted)] lp-tabular">
                    共 {chargeRows.length} 期
                  </span>
                )}
              </div>

              {loadingCharges && (
                <div className="py-6 text-center text-xs text-[var(--lp-ink-muted)]">
                  正在加载扣款记录…
                </div>
              )}

              {!loadingCharges && chargesError && (
                <div
                  role="alert"
                  className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3 py-2.5 text-xs"
                >
                  {chargesError}
                </div>
              )}

              {!loadingCharges && !chargesError && chargeRows && chargeRows.length === 0 && (
                <div className="py-6 text-center text-xs text-[var(--lp-ink-muted)] bg-[var(--lp-surface)] rounded-[var(--lp-radius-md)]">
                  暂无已生成的历史扣款记录
                </div>
              )}

              {!loadingCharges && !chargesError && chargeRows && chargeRows.length > 0 && (
                <div className="divide-y divide-[var(--lp-hairline)]">
                  {chargeRows.map((row) => {
                    const isFocused = row.dueDate === liveSelectedEvent.dueDate;
                    const busy = updatingChargeId === row.id;
                    return (
                      <div
                        key={row.id}
                        className={`py-2.5 flex items-center justify-between gap-2.5 ${
                          isFocused
                            ? "bg-[var(--lp-accent-soft)]/50 -mx-2 px-2 rounded-[var(--lp-radius-sm)]"
                            : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-nowrap">
                            <span className="text-[13px] font-medium text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
                              {row.dueDate}
                            </span>
                            <span
                              className={`inline-flex items-center h-[22px] px-2 rounded-full text-xs font-medium whitespace-nowrap shrink-0 ${statusBadgeClass(row.status)}`}
                            >
                              {CHARGE_STATUS_LABELS[row.status]}
                            </span>
                          </div>
                          {row.currency !== "CNY" && row.originalAmountCents > 0 && (
                            <div className="text-xs text-[var(--lp-ink-muted)] lp-tabular mt-0.5 whitespace-nowrap">
                              {row.currency}{" "}
                              {formatOriginalAmount(row.originalAmountCents, row.currency)}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[13px] font-semibold text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap mr-1">
                            {formatCentsToYuan(row.amountCents)}
                          </span>

                          {row.status === "pending" ? (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleUpdateChargeStatus(row, "paid")}
                                className="h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-accent-soft)] hover:bg-[var(--lp-accent-soft-hover)] text-[var(--lp-accent-fg)] text-xs font-semibold whitespace-nowrap transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                              >
                                {busy ? "…" : "确认已付"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleUpdateChargeStatus(row, "skipped")}
                                className="h-[26px] px-2 rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-strong)] text-[var(--lp-ink-secondary)] text-xs font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                              >
                                跳过
                              </button>
                            </>
                          ) : row.status === "paid" ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleUpdateChargeStatus(row, "pending")}
                              className="h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-strong)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] text-xs font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                            >
                              {busy ? "…" : "改待确认"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleUpdateChargeStatus(row, "paid")}
                              className="h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-strong)] text-[var(--lp-ink-secondary)] hover:text-[var(--lp-ink-primary)] text-xs font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-50 cursor-pointer"
                            >
                              {busy ? "…" : "恢复已付"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </FloatingDrawer>
    </section>
  );
}
