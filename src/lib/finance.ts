export type BillingCycle = "monthly" | "yearly";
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
  const a = parseDateParts(fromDate);
  const b = parseDateParts(toDate);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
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
): string {
  const start = parseDateParts(startDate);
  const ref = parseDateParts(referenceDate);

  if (startDate >= referenceDate) {
    return startDate;
  }

  if (billingCycle === "monthly") {
    const monthDiff = (ref.year - start.year) * 12 + (ref.month - start.month);
    const k = Math.max(0, monthDiff);
    const candidate = addMonthsAnchored(startDate, k);
    return candidate >= referenceDate ? candidate : addMonthsAnchored(startDate, k + 1);
  }

  const yearDiff = ref.year - start.year;
  const k = Math.max(0, yearDiff);
  const candidate = addYearsAnchored(startDate, k);
  return candidate >= referenceDate ? candidate : addYearsAnchored(startDate, k + 1);
}

/**
 * Resolves the effective next billing date for a stored subscription.
 * Keeps manual future overrides intact, and advances overdue active dates automatically.
 */
export function resolveEffectiveNextBillingDate(
  sub: Pick<SubscriptionSummaryInput, "startDate" | "nextBillingDate" | "billingCycle" | "status" | "autoRenew" | "trialEndDate">,
  referenceDate: string = getTodayDateString(),
): string {
  if (sub.autoRenew === false || sub.status === "cancelled" || sub.nextBillingDate >= referenceDate) {
    return sub.nextBillingDate;
  }
  const autoAligned = calculateNextBillingDate(sub.startDate, sub.billingCycle, sub.nextBillingDate);
  if (autoAligned === sub.nextBillingDate) {
    return calculateNextBillingDate(sub.startDate, sub.billingCycle, referenceDate);
  }
  return calculateNextBillingDate(sub.nextBillingDate, sub.billingCycle, referenceDate);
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
): number {
  if (billingCycle === "monthly") return amountCents;
  return Math.round(amountCents / 12);
}

/**
 * Sums the monthly equivalent cost across all active subscriptions so per-row
 * monthly equivalents add up identically to the page header total.
 */
export function calculateActiveMonthlyTotalCents(
  items: Array<Pick<SubscriptionSummaryInput, "amountCents" | "billingCycle" | "status">>,
): number {
  return items.reduce((sum, item) => {
    if (item.status !== "active") return sum;
    return sum + calculateMonthlyEquivalentCents(item.amountCents, item.billingCycle);
  }, 0);
}

/**
 * Determines whether an active subscription has a billing occurrence in the given YYYY-MM month.
 * Anchors on effective nextBillingDate so manual nextBillingDate overrides align between
 * the dashboard monthly due totals and the 7-day due-soon reminder.
 */
export function isSubscriptionDueInMonth(
  sub: Pick<SubscriptionSummaryInput, "startDate" | "nextBillingDate" | "billingCycle" | "status" | "autoRenew" | "trialEndDate">,
  yearMonth: string,
  referenceDate: string = getTodayDateString(),
): boolean {
  if (sub.status !== "active") return false;
  if (!isValidYearMonth(yearMonth) || !isValidDateString(sub.startDate)) return false;

  // With renewal off, the stored date is an exclusive cutoff, not a billing anchor.
  if (sub.autoRenew === false) {
    const occurrence = calculateNextBillingDate(sub.startDate, sub.billingCycle, yearMonth + "-01");
    return occurrence.startsWith(yearMonth) && occurrence < sub.nextBillingDate &&
      (!sub.trialEndDate || occurrence > sub.trialEndDate);
  }

  const startMonth = sub.startDate.slice(0, 7);
  if (yearMonth < startMonth) return false;

  const effectiveNext = isValidDateString(sub.nextBillingDate)
    ? resolveEffectiveNextBillingDate(sub, referenceDate)
    : calculateNextBillingDate(sub.startDate, sub.billingCycle, referenceDate);

  const anchorMonth = effectiveNext.slice(0, 7);
  const refMonth = referenceDate.slice(0, 7);

  if (yearMonth < anchorMonth) {
    if (sub.startDate > referenceDate) {
      return false;
    }
    if (yearMonth > refMonth) {
      return false;
    }
    const cycleMonths = sub.billingCycle === "monthly" ? 1 : 12;
    if (
      yearMonth === refMonth &&
      startMonth === refMonth &&
      anchorMonth > shiftYearMonth(refMonth, cycleMonths)
    ) {
      return false;
    }
  }

  const anchor = parseYearMonthParts(anchorMonth);
  const target = parseYearMonthParts(yearMonth);
  const monthDiff = (target.year - anchor.year) * 12 + (target.month - anchor.month);
  if (sub.billingCycle === "yearly" && monthDiff % 12 !== 0) return false;
  if (!sub.trialEndDate) return true;

  // Preserve the original billing day across short months for aligned schedules.
  const aligned = calculateNextBillingDate(sub.startDate, sub.billingCycle, effectiveNext) === effectiveNext;
  const occurrence = aligned
    ? calculateNextBillingDate(sub.startDate, sub.billingCycle, yearMonth + "-01")
    : addMonthsAnchored(effectiveNext, monthDiff);
  return occurrence > sub.trialEndDate;
}

export function calculateMonthlyDashboardSummary(params: {
  targetMonth: string;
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

  const computeMonthTotals = (month: string) => {
    let purchaseTotalCents = 0;
    let purchaseCount = 0;
    let subscriptionTotalCents = 0;
    let dueSubscriptionCount = 0;

    for (const p of purchases) {
      if (p.purchaseDate.startsWith(month)) {
        purchaseTotalCents += p.amountCents;
        purchaseCount += 1;
      }
    }

    for (const s of subscriptions) {
      if (isSubscriptionDueInMonth(s, month, referenceDate)) {
        subscriptionTotalCents += s.amountCents;
        dueSubscriptionCount += 1;
      }
    }

    return {
      purchaseTotalCents,
      purchaseCount,
      subscriptionTotalCents,
      dueSubscriptionCount,
      totalCents: purchaseTotalCents + subscriptionTotalCents,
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

  for (const p of purchases) {
    if (p.purchaseDate.startsWith(targetMonth)) {
      addProvider(p);
      ensureBucket(p.categoryId).purchaseCents += p.amountCents;
    }
  }

  for (const s of subscriptions) {
    if (isSubscriptionDueInMonth(s, targetMonth, referenceDate)) {
      addProvider(s);
      ensureBucket(s.categoryId).subscriptionCents += s.amountCents;
    }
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
    const totals = computeMonthTotals(month);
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
