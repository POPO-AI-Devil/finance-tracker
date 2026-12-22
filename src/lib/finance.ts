export type BillingCycle = "monthly" | "yearly" | "quarterly" | "weekly" | "custom";

export function cycleLabel(cycle: BillingCycle, interval = 1) {
  return { monthly: "月付", yearly: "年付", weekly: "周付", quarterly: "季付", custom: `每 ${interval} 个月` }[cycle];
}

function cycleMonths(cycle: BillingCycle, interval = 1) {
  if (cycle === "custom" && (!Number.isInteger(interval) || interval < 1)) throw new Error("Invalid interval");
  return { monthly: 1, yearly: 12, quarterly: 3, custom: interval, weekly: 0 }[cycle];
}

export function addDays(date: string, days: number) {
  const value = new Date(date + "T00:00:00Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export type SubscriptionStatus = "active" | "cancelled";
export type SubscriptionStatusFilter = "all" | "active" | "cancelled" | "dueSoon";

export const SUBSCRIPTION_STATUS_FILTERS: readonly SubscriptionStatusFilter[] = [
  "all",
  "active",
  "cancelled",
  "dueSoon",
];

export function matchesSubscriptionFilter(
  item: {
    status: SubscriptionStatus;
    expired?: boolean;
    dueSoon?: boolean;
    provider?: string;
  },
  filters: {
    provider?: string;
    status?: SubscriptionStatusFilter;
  },
): boolean {
  if (filters.provider && item.provider !== filters.provider) {
    return false;
  }
  switch (filters.status ?? "all") {
    case "active":
      return item.status === "active" && !item.expired;
    case "cancelled":
      return item.status === "cancelled";
    case "dueSoon":
      return Boolean(item.dueSoon);
    case "all":
      return true;
  }
}

export function buildSubscriptionsExportUrl(filters: {
  provider?: string;
  status?: SubscriptionStatusFilter;
}): string {
  const params = new URLSearchParams();
  const provider = filters.provider?.trim();
  if (provider) params.set("provider", provider);
  if (filters.status && filters.status !== "all") {
    params.set("status", filters.status);
  }
  const qs = params.toString();
  return `/api/export/subscriptions${qs ? `?${qs}` : ""}`;
}

export type SubscriptionEmptyState = "none" | "no_subscriptions" | "no_matches";

export function getSubscriptionEmptyState(
  totalSubscriptions: number,
  filteredSubscriptions: number,
): SubscriptionEmptyState {
  if (filteredSubscriptions > 0) return "none";
  return totalSubscriptions === 0 ? "no_subscriptions" : "no_matches";
}

export function isDashboardEmpty(params: {
  hasAnyRecords?: boolean;
  totalCents: number;
  previousMonthTotalCents: number;
  activeMonthlyTotalCents: number;
  dueSoonCount: number;
  monthlyTrend: Array<{ totalCents: number }>;
}): boolean {
  if (params.hasAnyRecords !== undefined) {
    return !params.hasAnyRecords;
  }
  return (
    params.totalCents === 0 &&
    params.previousMonthTotalCents === 0 &&
    params.activeMonthlyTotalCents === 0 &&
    params.dueSoonCount === 0 &&
    params.monthlyTrend.every((point) => point.totalCents === 0)
  );
}

export interface CategorySummaryInput {
  id: number;
  name: string;
  color: string;
}

export interface PurchaseSummaryInput {
  id: number;
  provider?: string;
  amountCents: number;
  categoryId: number;
  purchaseDate: string; // YYYY-MM-DD
}

export interface SubscriptionSummaryInput {
  autoRenew?: boolean;
  trialEndDate?: string | null;
  id: number;
  provider?: string;
  amountCents: number;
  billingCycle: BillingCycle;
  intervalMonths?: number;
  billingAnchor?: string | null;
  startDate: string; // YYYY-MM-DD
  nextBillingDate: string; // YYYY-MM-DD
  status: SubscriptionStatus;
  categoryId: number;
}

export interface CategoryBreakdownItem {
  categoryId: number;
  categoryName: string;
  color: string;
  purchaseCents: number;
  subscriptionCents: number;
  totalCents: number;
  percentage: number;
}

export interface MonthlyTrendPoint {
  month: string; // YYYY-MM
  label: string; // e.g. 26/01
  purchaseCents: number;
  subscriptionCents: number;
  totalCents: number;
}

export interface MonthlyDashboardSummary {
  month: string;
  purchaseTotalCents: number;
  purchaseCount: number;
  subscriptionTotalCents: number;
  subscriptionTotals: Record<"pending" | "paid" | "estimated", number>;
  dueSubscriptionCount: number;
  totalCents: number;
  previousMonthTotalCents: number;
  providerBreakdown: { provider: string; totalCents: number }[];
  categoryBreakdown: CategoryBreakdownItem[];
  typeBreakdown: {
    purchaseCents: number;
    subscriptionCents: number;
    purchasePercentage: number;
    subscriptionPercentage: number;
  };
  monthlyTrend: MonthlyTrendPoint[];
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidDateString(dateStr: string): boolean {
  const match = DATE_RE.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  const maxDay = getDaysInMonth(year, month);
  return day >= 1 && day <= maxDay;
}

export function isValidYearMonth(monthStr: string): boolean {
  const match = MONTH_RE.exec(monthStr);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y, month: m, day: d };
}

function parseYearMonthParts(monthStr: string): { year: number; month: number } {
  if (!isValidYearMonth(monthStr)) {
    throw new Error(`Invalid YYYY-MM month string: ${monthStr}`);
  }
  const [y, m] = monthStr.split("-").map(Number);
  return { year: y, month: m };
}

export function formatDateParts(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, "0");
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatYearMonthParts(year: number, month: number): string {
  const y = String(year).padStart(4, "0");
  const m = String(month).padStart(2, "0");
  return `${y}-${m}`;
}

export function getTodayDateString(now: Date = new Date()): string {
  return formatDateParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function getCurrentYearMonth(now: Date = new Date()): string {
  return formatYearMonthParts(now.getFullYear(), now.getMonth() + 1);
}

export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const { year, month } = parseYearMonthParts(yearMonth);
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return formatYearMonthParts(nextYear, nextMonth);
}

export function getRecentYearMonths(endMonth: string, count = 12): string[] {
  const result: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    result.push(shiftYearMonth(endMonth, -offset));
  }
  return result;
}

/**
 * Adds months to an anchor date while preserving the anchor day-of-month
 * (clamped to the target month's last day, e.g. Jan 31 + 1 month -> Feb 28, + 2 months -> Mar 31).
 */
export function addMonthsAnchored(anchorDate: string, monthsToAdd: number): string {
  const { year, month, day } = parseDateParts(anchorDate);
  const totalMonths = year * 12 + (month - 1) + monthsToAdd;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const maxDay = getDaysInMonth(nextYear, nextMonth);
  return formatDateParts(nextYear, nextMonth, Math.min(day, maxDay));
}

export function addYearsAnchored(anchorDate: string, yearsToAdd: number): string {
  return addMonthsAnchored(anchorDate, yearsToAdd * 12);
}

export function diffCalendarDays(fromDate: string, toDate: string): number {
  parseDateParts(fromDate);
  parseDateParts(toDate);
  const utcA = Date.parse(fromDate);
  const utcB = Date.parse(toDate);
  return Math.round((utcB - utcA) / 86_400_000);
}

/**
 * Parses a Yuan string or number into integer cents (分) without floating-point precision loss.
 * Returns null if invalid or has more than 2 decimal places.
 */
export function parseYuanToCents(input: string | number): number | null {
  const raw = typeof input === "number" ? String(input) : input;
  const trimmed = raw.trim();
  if (trimmed.includes(",") && !/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/,/g, "");

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;

  const whole = Number(match[1]);
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  const cents = whole * 100 + frac;
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

export function formatCentsToYuan(
  cents: number,
  options: { withSymbol?: boolean; trimTrailingZeros?: boolean } = {},
): string {
  const { withSymbol = true, trimTrailingZeros = false } = options;
  const isNegative = cents < 0;
  const absCents = Math.abs(Math.round(cents));
  const yuan = absCents / 100;
  const formatted = yuan.toLocaleString("zh-CN", {
    minimumFractionDigits: trimTrailingZeros && absCents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  const prefix = `${isNegative ? "-" : ""}${withSymbol ? "¥" : ""}`;
  return `${prefix}${formatted}`;
}

export function isWholeUnitCurrency(currency: string): boolean {
  return currency === "JPY" || currency === "KRW";
}

export function formatOriginalAmount(cents: number, currency: string): string {
  // Keep legacy fractional records visible rather than rounding away their value.
  return isWholeUnitCurrency(currency) && cents % 100 === 0
    ? String(cents / 100)
    : formatCentsForInput(cents);
}

export function formatCentsForInput(cents: number): string {
  const absCents = Math.abs(Math.round(cents));
  const whole = Math.floor(absCents / 100);
  const frac = String(absCents % 100).padStart(2, "0");
  return `${cents < 0 ? "-" : ""}${whole}.${frac}`;
}

/**
 * Calculates the next billing date >= referenceDate anchored on startDate.
 */
export function calculateNextBillingDate(
  startDate: string,
  billingCycle: BillingCycle,
  referenceDate: string = getTodayDateString(),
  intervalMonths = 1,
): string {
  const start = parseDateParts(startDate);
  const ref = parseDateParts(referenceDate);
  if (startDate >= referenceDate) return startDate;
  if (billingCycle === "weekly") {
    return addDays(startDate, 7 * Math.ceil(diffCalendarDays(startDate, referenceDate) / 7));
  }
  const step = cycleMonths(billingCycle, intervalMonths);
  const diff = (ref.year - start.year) * 12 + ref.month - start.month;
  const offset = Math.floor(diff / step) * step;
  const candidate = addMonthsAnchored(startDate, offset);
  return candidate >= referenceDate ? candidate : addMonthsAnchored(startDate, offset + step);
}

type Schedule = Pick<SubscriptionSummaryInput, "startDate" | "nextBillingDate" | "billingCycle" |
  "status" | "autoRenew" | "trialEndDate" | "intervalMonths" | "billingAnchor">;

export function scheduleAnchor(sub: Schedule) {
  if (sub.billingAnchor) return sub.billingAnchor;
  const aligned = calculateNextBillingDate(sub.startDate, sub.billingCycle, sub.nextBillingDate, sub.intervalMonths);
  return sub.autoRenew === false || aligned === sub.nextBillingDate ? sub.startDate : sub.nextBillingDate;
}

export function resolveEffectiveNextBillingDate(sub: Schedule, referenceDate = getTodayDateString()): string {
  if (sub.autoRenew === false || sub.status === "cancelled") return sub.nextBillingDate;
  const from = referenceDate > sub.nextBillingDate ? referenceDate : sub.nextBillingDate;
  return calculateNextBillingDate(scheduleAnchor(sub), sub.billingCycle,
    sub.trialEndDate && sub.trialEndDate >= from ? addDays(sub.trialEndDate, 1) : from, sub.intervalMonths);
}

export function dueDates(sub: Schedule, from: string, through: string): string[] {
  if (sub.status !== "active" || from > through || (sub.trialEndDate && sub.trialEndDate >= through)) return [];
  const anchor = scheduleAnchor(sub);
  const first = sub.trialEndDate && sub.trialEndDate >= from ? addDays(sub.trialEndDate, 1) : from;
  const dates: string[] = [];
  let date = calculateNextBillingDate(anchor, sub.billingCycle, first, sub.intervalMonths);
  while (date.length === 10 && date <= through && (sub.autoRenew !== false || date < sub.nextBillingDate)) {
    dates.push(date);
    if (date === through || date === "9999-12-31") break;
    date = calculateNextBillingDate(anchor, sub.billingCycle, addDays(date, 1), sub.intervalMonths);
  }
  return dates;
}

/** Existing subscriptions never regenerate a period already processed under an older schedule. */
export function missingChargeDates(
  sub: Schedule & { generatedThrough: string | null; updatedAt: string },
  today: string,
) {
  if (sub.generatedThrough === "") {
    // The old schema has no cancellation timestamp. Use the last edit as an upper bound.
    const edited = getTodayDateString(new Date(sub.updatedAt));
    const end = sub.status === "cancelled" && edited < today ? edited : today;
    return dueDates({ ...sub, billingAnchor: sub.startDate, status: "active", nextBillingDate: sub.autoRenew === false
      ? sub.nextBillingDate : sub.startDate }, sub.startDate, end);
  }
  let from = sub.generatedThrough ? addDays(sub.generatedThrough, 1) : sub.startDate;
  if (sub.generatedThrough && sub.autoRenew !== false && from < sub.nextBillingDate) from = sub.nextBillingDate;
  return dueDates(sub, from, today);
}

export function subscriptionStatusLabel(item: {
  status: SubscriptionStatus;
  expired?: boolean;
  inTrial?: boolean;
  upcomingTrial?: boolean;
}): string {
  if (item.status === "cancelled") return "已取消";
  if (item.expired) return "已到期";
  if (item.upcomingTrial) return "待试用";
  return item.inTrial ? "试用中" : "在用";
}

export function getDaysUntilNextBilling(
  nextBillingDate: string,
  referenceDate: string = getTodayDateString(),
): number {
  return diffCalendarDays(referenceDate, nextBillingDate);
}

export function isSubscriptionDueSoon(
  sub: Pick<SubscriptionSummaryInput, "nextBillingDate" | "status">,
  referenceDate: string = getTodayDateString(),
  windowDays = 7,
): boolean {
  if (sub.status !== "active") return false;
  const days = getDaysUntilNextBilling(sub.nextBillingDate, referenceDate);
  return days >= 0 && days <= windowDays;
}

/**
 * Converts a subscription amount to its monthly equivalent in integer cents (分).
 * Yearly subscriptions are converted by dividing by 12 and rounding to the nearest cent.
 */
export function calculateMonthlyEquivalentCents(
  amountCents: number,
  billingCycle: BillingCycle,
  intervalMonths = 1,
): number {
  if (billingCycle === "weekly") return Math.round(amountCents * 52 / 12);
  return Math.round(amountCents / cycleMonths(billingCycle, intervalMonths));
}

/**
 * Sums the monthly equivalent cost across all active subscriptions so per-row
 * monthly equivalents add up identically to the page header total.
 */
export function calculateActiveMonthlyTotalCents(
  items: Array<Pick<SubscriptionSummaryInput, "amountCents" | "billingCycle" | "status" | "intervalMonths">>,
): number {
  return items.reduce((sum, item) => {
    if (item.status !== "active") return sum;
    return sum + calculateMonthlyEquivalentCents(item.amountCents, item.billingCycle, item.intervalMonths);
  }, 0);
}

function monthDates(sub: Schedule, month: string, today: string, futureOnly: boolean) {
  const {year, month: m} = parseYearMonthParts(month);
  let from = month + "-01";
  if (futureOnly && from <= today) from = addDays(today, 1);
  if (sub.autoRenew !== false && from > today && from < sub.nextBillingDate) from = sub.nextBillingDate;
  return dueDates(sub, from, formatDateParts(year, m, getDaysInMonth(year, m)));
}

export function isSubscriptionDueInMonth(sub: Schedule, month: string, referenceDate = getTodayDateString()) {
  return isValidYearMonth(month) && monthDates(sub, month, referenceDate, false).length > 0;
}

type ChargeInput = {
  subscriptionId: number;
  dueDate: string;
  status: "pending" | "paid" | "skipped";
  amountCents: number;
};

export function monthlyCharges<T extends SubscriptionSummaryInput>(
  subscriptions: T[], records: ChargeInput[] | undefined, month: string, today: string,
) {
  const byId = new Map(subscriptions.map(s => [s.id, s]));
  const events: { sub: T; dueDate: string; status: "paid" | "pending" | "estimated"; amountCents: number }[] = [];
  const recorded = new Set<string>();
  for (const charge of records ?? []) {
    const sub = byId.get(charge.subscriptionId);
    if (!sub || !charge.dueDate.startsWith(month)) continue;
    recorded.add(sub.id + "/" + charge.dueDate);
    if (charge.status !== "skipped") events.push({ ...charge, sub, status: charge.status });
  }
  for (const sub of subscriptions) {
    for (const dueDate of monthDates(sub, month, today, records !== undefined)) {
      if (!recorded.has(sub.id + "/" + dueDate)) {
        events.push({ sub, dueDate, status: "estimated", amountCents: sub.amountCents });
      }
    }
  }
  const totals = { paid: 0, pending: 0, estimated: 0 };
  for (const event of events) totals[event.status] += event.amountCents;
  return { events, totals, total: totals.paid + totals.pending + totals.estimated };
}

export function calculateMonthlyDashboardSummary(params: {
  targetMonth: string;
  charges?: ChargeInput[];
  purchases: PurchaseSummaryInput[];
  subscriptions: SubscriptionSummaryInput[];
  categories: CategorySummaryInput[];
  trendMonths?: number;
  referenceDate?: string;
}): MonthlyDashboardSummary {
  const {
    targetMonth,
    purchases,
    subscriptions,
    categories,
    trendMonths = 12,
    referenceDate = getTodayDateString(),
  } = params;
  if (!isValidYearMonth(targetMonth)) {
    throw new Error(`Invalid targetMonth: ${targetMonth}`);
  }

  const categoryMap = new Map<number, CategorySummaryInput>();
  for (const category of categories) {
    categoryMap.set(category.id, category);
  }

  function groupByMonth<T>(rows: T[], date: (row: T) => string) {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
      const month = date(row).slice(0, 7);
      const group = groups.get(month);
      if (group) group.push(row);
      else groups.set(month, [row]);
    }
    return groups;
  }
  const payments = groupByMonth(purchases, p => p.purchaseDate);
  const history = groupByMonth(params.charges ?? [], c => c.dueDate);
  const computeMonthTotals = (month: string) => {
    let purchaseTotalCents = 0;
    let purchaseCount = 0;
    const charges = monthlyCharges(subscriptions, params.charges ? history.get(month) ?? [] : undefined, month, referenceDate);

    for (const p of payments.get(month) ?? []) {
      if (p.purchaseDate.startsWith(month)) {
        purchaseTotalCents += p.amountCents;
        purchaseCount += 1;
      }
    }

    return {
      purchaseTotalCents,
      purchaseCount,
      subscriptionTotalCents: charges.total,
      subscriptionTotals: charges.totals,
      events: charges.events,
      dueSubscriptionCount: charges.events.length,
      totalCents: purchaseTotalCents + charges.total,
    };
  };

  const currentTotals = computeMonthTotals(targetMonth);
  const prevTotals = computeMonthTotals(shiftYearMonth(targetMonth, -1));

  const categoryBuckets = new Map<
    number,
    { categoryId: number; categoryName: string; color: string; purchaseCents: number; subscriptionCents: number }
  >();

  const providers = new Map<string, number>();
  function addProvider({ provider, amountCents }: PurchaseSummaryInput | SubscriptionSummaryInput) {
    if (provider) providers.set(provider, (providers.get(provider) ?? 0) + amountCents);
  }

  const ensureBucket = (categoryId: number) => {
    const existing = categoryBuckets.get(categoryId);
    if (existing) return existing;
    const cat = categoryMap.get(categoryId);
    const created = {
      categoryId,
      categoryName: cat?.name ?? "未分类",
      color: cat?.color ?? "#64748b",
      purchaseCents: 0,
      subscriptionCents: 0,
    };
    categoryBuckets.set(categoryId, created);
    return created;
  };

  for (const p of payments.get(targetMonth) ?? []) {
    if (p.purchaseDate.startsWith(targetMonth)) {
      addProvider(p);
      ensureBucket(p.categoryId).purchaseCents += p.amountCents;
    }
  }

  for (const { sub, amountCents } of currentTotals.events) {
    addProvider({ ...sub, amountCents });
    ensureBucket(sub.categoryId).subscriptionCents += amountCents;
  }

  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(categoryBuckets.values())
    .map((bucket) => {
      const totalCents = bucket.purchaseCents + bucket.subscriptionCents;
      const percentage =
        currentTotals.totalCents > 0
          ? Math.round((totalCents / currentTotals.totalCents) * 1000) / 10
          : 0;
      return {
        ...bucket,
        totalCents,
        percentage,
      };
    })
    .filter((item) => item.totalCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents);

  const purchasePercentage =
    currentTotals.totalCents > 0
      ? Math.round((currentTotals.purchaseTotalCents / currentTotals.totalCents) * 1000) / 10
      : 0;
  const subscriptionPercentage =
    currentTotals.totalCents > 0
      ? Math.round((currentTotals.subscriptionTotalCents / currentTotals.totalCents) * 1000) / 10
      : 0;

  const months = getRecentYearMonths(targetMonth, trendMonths);
  const monthlyTrend: MonthlyTrendPoint[] = months.map((month) => {
    const totals = month === targetMonth ? currentTotals : computeMonthTotals(month);
    return {
      month,
      label: `${month.slice(2, 4)}/${month.slice(5, 7)}`,
      purchaseCents: totals.purchaseTotalCents,
      subscriptionCents: totals.subscriptionTotalCents,
      totalCents: totals.totalCents,
    };
  });

  return {
    month: targetMonth,
    purchaseTotalCents: currentTotals.purchaseTotalCents,
    purchaseCount: currentTotals.purchaseCount,
    subscriptionTotals: currentTotals.subscriptionTotals,
    subscriptionTotalCents: currentTotals.subscriptionTotalCents,
    dueSubscriptionCount: currentTotals.dueSubscriptionCount,
    totalCents: currentTotals.totalCents,
    previousMonthTotalCents: prevTotals.totalCents,
    providerBreakdown: Array.from(providers, ([provider, totalCents]) => ({ provider, totalCents }))
      .sort((a, b) => b.totalCents - a.totalCents).slice(0, 10),
    categoryBreakdown,
    typeBreakdown: {
      purchaseCents: currentTotals.purchaseTotalCents,
      subscriptionCents: currentTotals.subscriptionTotalCents,
      purchasePercentage,
      subscriptionPercentage,
    },
    monthlyTrend,
  };
}
