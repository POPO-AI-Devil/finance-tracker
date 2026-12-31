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
  formatCalendarPillAmount,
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
  });
});
