import fs from "node:fs";
import path from "node:path";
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

import {
  buildCalendarGridCells,
  CalendarClient,
  computeCalendarHealthSegments,
  eventDotClass,
  eventPillClass,
  formatCalendarPillAmount,
  statusBadgeClass,
  type CalendarEventItem,
} from "./CalendarClient";

function makeEvent(overrides: Partial<CalendarEventItem> = {}): CalendarEventItem {
  return {
    key: "1/2026-10-21",
    chargeId: 10,
    subscriptionId: 1,
    subName: "ChatGPT Plus",
    provider: "OpenAI",
    paymentMethod: "招行信用卡",
    categoryName: "AI 服务",
    categoryColor: "#0f766e",
    billingCycle: "monthly",
    intervalMonths: 1,
    autoRenew: true,
    subStatus: "active",
    nextBillingDate: "2026-10-21",
    monthlyEquivalentCents: 14500,
    dueDate: "2026-10-21",
    status: "pending",
    amountCents: 14500,
    currency: "USD",
    originalAmountCents: 2000,
    note: "",
    ...overrides,
  };
}

describe("CalendarClient", () => {
  it("computes health bar percentages accurately and safely for zero total", () => {
    expect(
      computeCalendarHealthSegments({ paid: 0, pending: 0, estimated: 0 }, 0),
    ).toEqual({ paidPct: 0, pendingPct: 0, estimatedPct: 0 });

    const segs = computeCalendarHealthSegments(
      { paid: 121000, pending: 28500, estimated: 42950 },
      192450,
    );
    expect(segs.paidPct).toBeCloseTo(62.9, 1);
    expect(segs.pendingPct).toBeCloseTo(14.8, 1);
    expect(segs.estimatedPct).toBeCloseTo(22.3, 1);
    expect(segs.paidPct + segs.pendingPct + segs.estimatedPct).toBeLessThanOrEqual(100);
  });

  it("builds Monday-first 7-column calendar cells with leading and trailing padding", () => {
    // October 2026 starts on Thursday -> offset 3, 31 days -> 35 cells (5 rows)
    const cells = buildCalendarGridCells({
      month: "2026-10",
      daysInMonth: 31,
      offset: 3,
    });
    expect(cells).toHaveLength(35);
    expect(cells.slice(0, 3).every((c) => c.kind === "empty")).toBe(true);
    expect(cells[3]).toEqual({
      kind: "day",
      key: "2026-10-01",
      day: 1,
      date: "2026-10-01",
    });
    expect(cells[33]).toEqual({
      kind: "day",
      key: "2026-10-31",
      day: 31,
      date: "2026-10-31",
    });
    expect(cells[34].kind).toBe("empty");
  });

  it("formats compact pill amounts without trailing .00 when whole yuan", () => {
    expect(formatCalendarPillAmount(14500)).toBe("¥145");
    expect(formatCalendarPillAmount(6850)).toBe("¥68.50");
  });

  it("renders month stepper, top 3-state health bar, today circle, and interactive event buttons", () => {
    const events: CalendarEventItem[] = [
      makeEvent({
        key: "2/2026-10-02",
        chargeId: 11,
        subscriptionId: 2,
        subName: "Claude Pro",
        dueDate: "2026-10-02",
        status: "paid",
        amountCents: 14500,
      }),
      makeEvent({
        key: "1/2026-10-21",
        chargeId: 10,
        subscriptionId: 1,
        subName: "ChatGPT Plus",
        dueDate: "2026-10-21",
        status: "pending",
        amountCents: 14500,
      }),
      makeEvent({
        key: "3/2026-10-24",
        chargeId: null,
        subscriptionId: 3,
        subName: "iCloud+ 2TB",
        dueDate: "2026-10-24",
        status: "estimated",
        amountCents: 6800,
      }),
    ];

    const html = renderToStaticMarkup(
      React.createElement(CalendarClient, {
        month: "2026-10",
        year: 2026,
        monthNumber: 10,
        daysInMonth: 31,
        offset: 3,
        today: "2026-10-19",
        prevMonth: "2026-09",
        nextMonth: "2026-11",
        events,
        totals: { paid: 14500, pending: 14500, estimated: 6800 },
        total: 35800,
      }),
    );

    expect(html).toContain("续费日历");
    expect(html).toContain('href="/calendar?month=2026-09"');
    expect(html).toContain('href="/calendar?month=2026-11"');
    expect(html).toContain("2026 年 10 月");
    expect(html).toContain("当月扣款进度");
    expect(html).toContain("当月合计");
    expect(html).toContain("¥358.00");
    expect(html).toContain("周一");
    expect(html).toContain("周日");
    expect(html).toContain('dateTime="2026-10-19"');
    expect(html).toContain("bg-[var(--lp-accent)]");
    expect(html).toContain("Claude Pro");
    expect(html).toContain("ChatGPT Plus");
    expect(html).toContain("iCloud+ 2TB");
    expect(html).toContain("¥145");
    expect(html).toContain("¥68");
    expect(html).toContain('data-calendar-grid="full-height"');
    expect(html).toContain("grid-template-rows:repeat(5, minmax(0, 1fr))");
    expect(html).toContain("shrink-0 whitespace-nowrap lp-tabular font-semibold");
    expect(html).not.toMatch(/text-\[1[01](?:\.\d+)?px\]/);

    // Progress bar, legend swatches, and calendar pills stay 100% synchronized across all 3 states
    expect(html).toContain('data-progress-status="paid"');
    expect(html).toContain('data-progress-status="pending"');
    expect(html).toContain('data-progress-status="estimated"');
    expect(html).toContain('data-legend-status="paid"');
    expect(html).toContain('data-legend-status="pending"');
    expect(html).toContain('data-legend-status="estimated"');
    expect(html).toContain('data-event-status="paid"');
    expect(html).toContain('data-event-status="pending"');
    expect(html).toContain('data-event-status="estimated"');
    expect(html).toContain("bg-[var(--lp-cal-paid-bar)]");
    expect(html).toContain("bg-[var(--lp-cal-pending-bar)]");
    expect(html).toContain("bg-[var(--lp-cal-estimated-bar)]");
    expect(html).toContain("w-1.5 h-1.5 rounded-full shrink-0");
    // Estimated renewal pills must never regress to dull neutral gray
    expect(html).not.toContain("lp-neutral-bg");
  });

  it("assigns distinct semantic color tokens, 3px left bar, and hairline border to paid, pending, and estimated states", () => {
    const paidPill = eventPillClass("paid");
    const pendingPill = eventPillClass("pending");
    const estimatedPill = eventPillClass("estimated");

    expect(paidPill).toContain("--lp-cal-paid-bg");
    expect(paidPill).toContain("--lp-cal-paid-fg");
    expect(paidPill).toContain("--lp-cal-paid-border");
    expect(paidPill).toContain("--lp-cal-paid-bar");
    expect(paidPill).toContain("border-l-[3px]");
    expect(paidPill).toContain("border ");

    expect(pendingPill).toContain("--lp-cal-pending-bg");
    expect(pendingPill).toContain("--lp-cal-pending-fg");
    expect(pendingPill).toContain("--lp-cal-pending-border");
    expect(pendingPill).toContain("--lp-cal-pending-bar");
    expect(pendingPill).toContain("border-l-[3px]");
    expect(pendingPill).toContain("border ");

    expect(estimatedPill).toContain("--lp-cal-estimated-bg");
    expect(estimatedPill).toContain("--lp-cal-estimated-fg");
    expect(estimatedPill).toContain("--lp-cal-estimated-border");
    expect(estimatedPill).toContain("--lp-cal-estimated-bar");
    expect(estimatedPill).toContain("border-l-[3px]");
    expect(estimatedPill).toContain("border ");
    expect(estimatedPill).not.toContain("lp-neutral-bg");
    expect(estimatedPill).not.toContain("lp-neutral-fg");

    expect(new Set([paidPill, pendingPill, estimatedPill]).size).toBe(3);

    expect(eventDotClass("paid")).toContain("--lp-cal-paid-bar");
    expect(eventDotClass("pending")).toContain("--lp-cal-pending-bar");
    expect(eventDotClass("estimated")).toContain("--lp-cal-estimated-bar");

    expect(statusBadgeClass("paid")).toContain("--lp-cal-paid-bg");
    expect(statusBadgeClass("pending")).toContain("--lp-cal-pending-bg");
    expect(statusBadgeClass("estimated")).toContain("--lp-cal-estimated-bg");
    expect(statusBadgeClass("estimated")).not.toContain("lp-neutral-bg");
    expect(statusBadgeClass("skipped")).toContain("--lp-neutral-bg");
  });

  it("defines calendar 3-state tokens for both aurora and titanium themes in globals.css", () => {
    const cssPath = path.resolve(process.cwd(), "src/app/globals.css");
    const css = fs.readFileSync(cssPath, "utf8");

    const auroraStart = css.indexOf('[data-theme="aurora"]');
    const titaniumStart = css.indexOf('[data-theme="titanium"]');
    const htmlStart = css.indexOf("html {");
    expect(auroraStart).toBeGreaterThan(-1);
    expect(titaniumStart).toBeGreaterThan(auroraStart);
    expect(htmlStart).toBeGreaterThan(titaniumStart);

    const auroraBlock = css.slice(auroraStart, titaniumStart);
    const titaniumBlock = css.slice(titaniumStart, htmlStart);

    const requiredCalendarTokens = [
      "--lp-cal-paid-bar:",
      "--lp-cal-paid-bg:",
      "--lp-cal-paid-bg-hover:",
      "--lp-cal-paid-border:",
      "--lp-cal-paid-fg:",
      "--lp-cal-pending-bar:",
      "--lp-cal-pending-bg:",
      "--lp-cal-pending-bg-hover:",
      "--lp-cal-pending-border:",
      "--lp-cal-pending-fg:",
      "--lp-cal-estimated-bar:",
      "--lp-cal-estimated-bg:",
      "--lp-cal-estimated-bg-hover:",
      "--lp-cal-estimated-border:",
      "--lp-cal-estimated-fg:",
    ];

    for (const token of requiredCalendarTokens) {
      expect(auroraBlock).toContain(token);
      expect(titaniumBlock).toContain(token);
    }

    // Both aurora and titanium use distinct vibrant blue/indigo for estimated (never neutral gray)
    expect(auroraBlock).toContain("--lp-cal-estimated-bar: #2563eb;");
    expect(titaniumBlock).toContain("--lp-cal-estimated-bar: #4f46e5;");
  });
});
