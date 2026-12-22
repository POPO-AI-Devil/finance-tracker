import {
  calculateNextBillingDate,
  getTodayDateString,
  isWholeUnitCurrency,
  isValidDateString,
  isValidYearMonth,
  parseYuanToCents,
  type BillingCycle,
  type SubscriptionStatus,
} from "./finance";
import {
  EXTENDED_SUBSCRIPTION_STATUS_FILTERS,
  type ExtendedSubscriptionStatusFilter,
} from "./subscription-filters";

/** Maximum allowed single transaction / subscription amount: 100,000,000.00 CNY (1 亿元) */
export const MAX_AMOUNT_CENTS = 10_000_000_000;
export const MAX_FILTER_TEXT_LENGTH = 128;

function hasNulByte(value: string): boolean {
  return value.includes("\0");
}

function validateSafeText(
  raw: unknown,
  label: string,
  maxLength: number,
  options?: { required?: boolean; requiredMessage?: string },
): ValidationResult<string> {
  if (raw === undefined) {
    if (options?.required) {
      return { ok: false, error: options.requiredMessage ?? `请填写${label}` };
    }
    return { ok: true, data: "" };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${label}须为文本` };
  }
  if (hasNulByte(raw)) {
    return { ok: false, error: `${label}包含无效字符` };
  }
  const trimmed = raw.trim();
  if (options?.required && !trimmed) {
    return { ok: false, error: options.requiredMessage ?? `请填写${label}` };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label}不能超过 ${maxLength} 个字符` };
  }
  return { ok: true, data: trimmed };
}

export const CURRENCIES = ["CNY", "USD", "EUR", "HKD", "JPY", "GBP", "SGD", "AUD", "CAD", "TWD", "KRW"];

export interface PaymentDetails {
  provider: string;
  paymentMethod: string;
  currency: string;
  originalAmountCents: number;
  amountCents: number;
}

export interface PurchasePayload extends PaymentDetails {
  name: string;
  categoryId: number;
  purchaseDate: string;
  channel: string;
  note: string;
}

export interface SubscriptionPayload extends PaymentDetails {
  autoRenew: boolean;
  trialEndDate: string | null;
  name: string;
  billingCycle: BillingCycle;
  intervalMonths?: number;
  startDate: string;
  nextBillingDate: string;
  status: SubscriptionStatus;
  categoryId: number;
  note: string;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

/** Merge before validation so explicit clears survive and amount aliases take precedence. */
export function mergeExpensePatch(
  existing: PurchasePayload | SubscriptionPayload,
  patch: unknown,
): unknown {
  if (!isPlainRecord(patch)) return patch;
  const merged: Record<string, unknown> = { ...existing, ...patch };
  if (!("amountCents" in patch) && ("amountYuan" in patch || "amount" in patch)) {
    delete merged.amountCents;
  }
  const changedCurrency = "currency" in patch && patch.currency !== existing.currency;
  if (!("originalAmountCents" in patch) && ("originalAmount" in patch || changedCurrency)) {
    delete merged.originalAmountCents;
  }
  return merged;
}

function resolveAmountCents(body: Record<string, unknown>): number | null {
  if ("amountCents" in body && body.amountCents !== undefined) {
    if (typeof body.amountCents === "number" && Number.isSafeInteger(body.amountCents)) {
      return body.amountCents;
    }
    return null;
  }
  if (typeof body.amountYuan === "string" || typeof body.amountYuan === "number") {
    return parseYuanToCents(body.amountYuan);
  }
  if (typeof body.amount === "string" || typeof body.amount === "number") {
    return parseYuanToCents(body.amount);
  }
  return null;
}

function isValidAmountCents(cents: number | null): cents is number {
  return (
    cents !== null &&
    Number.isSafeInteger(cents) &&
    cents > 0 &&
    cents <= MAX_AMOUNT_CENTS
  );
}

export function validatePayment(body: Record<string, unknown>): ValidationResult<PaymentDetails> {
  const { currency = "CNY", provider = "", paymentMethod = "" } = body;
  if (typeof currency !== "string" || !CURRENCIES.includes(currency)) {
    return { ok: false, error: "不支持该币种" };
  }
  if (typeof provider !== "string" || hasNulByte(provider) || provider.trim().length > 60) {
    return { ok: false, error: "服务商须为最多 60 个字符的有效文本" };
  }
  if (typeof paymentMethod !== "string" || hasNulByte(paymentMethod) || paymentMethod.trim().length > 60) {
    return { ok: false, error: "支付方式须为最多 60 个字符的有效文本" };
  }
  const amountCents = resolveAmountCents(body);
  if (!isValidAmountCents(amountCents)) {
    return { ok: false, error: "请输入大于 0 且不超过 100,000,000.00 的实付人民币金额（最多两位小数）" };
  }
  const originalAmountCents = currency === "CNY" ? amountCents : resolveAmountCents({
    amountCents: body.originalAmountCents, amount: body.originalAmount,
  });
  if (isWholeUnitCurrency(currency) && (originalAmountCents === null ||
      originalAmountCents % 100 !== 0 || String(body.originalAmount).includes("."))) {
    return { ok: false, error: currency + " 原币金额必须为整数" };
  }
  if (!isValidAmountCents(originalAmountCents)) {
    return { ok: false, error: "请输入有效的原币金额（最多两位小数）" };
  }
  return { ok: true, data: {
    amountCents, originalAmountCents, currency, provider: provider.trim(), paymentMethod: paymentMethod.trim(),
  } };
}

export function validatePurchasePayload(raw: unknown): ValidationResult<PurchasePayload> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "请求体格式无效" };
  }
  const body = raw;

  const nameRes = validateSafeText(body.name, "商品名称", 120, {
    required: true,
    requiredMessage: "请填写商品名称",
  });
  if (!nameRes.ok) return nameRes;
  const name = nameRes.data;

  const payment = validatePayment(body);
  if (!payment.ok) return payment;

  if (
    typeof body.categoryId !== "number" ||
    !Number.isSafeInteger(body.categoryId) ||
    body.categoryId <= 0
  ) {
    return { ok: false, error: "请选择有效的分类" };
  }
  const categoryId = body.categoryId;

  const purchaseDate = typeof body.purchaseDate === "string" ? body.purchaseDate.trim() : "";
  if (!isValidDateString(purchaseDate)) {
    return { ok: false, error: "请选择有效的购买日期（YYYY-MM-DD）" };
  }

  const channelRes = validateSafeText(body.channel, "购买渠道", 60);
  if (!channelRes.ok) return channelRes;
  const channel = channelRes.data;

  const noteRes = validateSafeText(body.note, "备注", 500);
  if (!noteRes.ok) return noteRes;
  const note = noteRes.data;

  return {
    ok: true,
    data: {
      name,
      ...payment.data,
      categoryId,
      purchaseDate,
      channel,
      note,
    },
  };
}

export function validateSubscriptionPayload(raw: unknown): ValidationResult<SubscriptionPayload> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "请求体格式无效" };
  }
  const body = raw;

  const nameRes = validateSafeText(body.name, "订阅名称", 120, {
    required: true,
    requiredMessage: "请填写订阅名称",
  });
  if (!nameRes.ok) return nameRes;
  const name = nameRes.data;

  const payment = validatePayment(body);
  if (!payment.ok) return payment;

  const billingCycle = body.billingCycle;
  if (billingCycle !== "monthly" && billingCycle !== "yearly" && billingCycle !== "weekly" &&
      billingCycle !== "quarterly" && billingCycle !== "custom") {
    return { ok: false, error: "扣费周期无效" };
  }

  const intervalMonths = billingCycle === "custom" ? body.intervalMonths : 1;
  if (typeof intervalMonths !== "number" || !Number.isInteger(intervalMonths) || intervalMonths < 1 || intervalMonths > 1200) {
    return { ok: false, error: "自定义周期须为 1 至 1200 个整月" };
  }

  const startDate = typeof body.startDate === "string" ? body.startDate.trim() : "";
  if (!isValidDateString(startDate)) {
    return { ok: false, error: "请选择有效的开始日期（YYYY-MM-DD）" };
  }

  const { autoRenew = true } = body;
  if (typeof autoRenew !== "boolean") return { ok: false, error: "自动续费须为布尔值" };
  const trialEndDate = body.trialEndDate === "" ? null : body.trialEndDate ?? null;
  if (trialEndDate !== null && (typeof trialEndDate !== "string" ||
      !isValidDateString(trialEndDate) || trialEndDate < startDate)) {
    return { ok: false, error: "试用截止日无效或早于开始日期" };
  }

  if (body.nextBillingDate !== undefined && typeof body.nextBillingDate !== "string") {
    return { ok: false, error: "下次扣费日格式无效（YYYY-MM-DD）" };
  }
  const rawNextBillingDate =
    typeof body.nextBillingDate === "string" ? body.nextBillingDate.trim() : "";
  const nextBillingDate = rawNextBillingDate
    ? rawNextBillingDate
    : calculateNextBillingDate(startDate, billingCycle, undefined, intervalMonths);
  if (!isValidDateString(nextBillingDate)) {
    return { ok: false, error: "下次扣费日格式无效（YYYY-MM-DD）" };
  }
  if (nextBillingDate < startDate) {
    return { ok: false, error: "下次扣费日不能早于开始日期" };
  }

  const status = body.status === undefined ? "active" : body.status;
  if (status !== "active" && status !== "cancelled") {
    return { ok: false, error: "订阅状态必须为在用或已取消" };
  }

  if (
    typeof body.categoryId !== "number" ||
    !Number.isSafeInteger(body.categoryId) ||
    body.categoryId <= 0
  ) {
    return { ok: false, error: "请选择有效的分类" };
  }
  const categoryId = body.categoryId;

  const noteRes = validateSafeText(body.note, "备注", 500);
  if (!noteRes.ok) return noteRes;
  const note = noteRes.data;

  return {
    ok: true,
    data: {
      name,
      ...payment.data,
      autoRenew,
      trialEndDate,
      billingCycle,
      ...(billingCycle === "custom" ? { intervalMonths } : {}),
      startDate,
      nextBillingDate,
      status,
      categoryId,
      note,
    },
  };
}

export function validateCategoryPayload(raw: unknown): ValidationResult<{ name: string; color: string }> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "请求体格式无效" };
  }
  const body = raw;
  const nameRes = validateSafeText(body.name, "分类名称", 24, {
    required: true,
    requiredMessage: "请输入分类名称",
  });
  if (!nameRes.ok) return nameRes;
  const name = nameRes.data;

  let color = "#64748b";
  if (body.color !== undefined) {
    if (typeof body.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(body.color.trim())) {
      return { ok: false, error: "分类颜色格式无效，请使用 #RRGGBB 格式" };
    }
    color = body.color.trim();
  }

  return {
    ok: true,
    data: { name, color },
  };
}

export const DEFAULT_PURCHASE_PAGE_SIZE = 50;
export const MAX_PURCHASE_PAGE_SIZE = 200;
export const PURCHASE_PAGE_SIZE_OPTIONS = [20, 50, 100, 200] as const;
export const MAX_BATCH_IDS = 500;

export interface PurchaseFilterParams {
  month?: string;
  categoryId?: number;
  provider?: string;
  paymentMethod?: string;
  search?: string;
  note?: string;
  minAmountCents?: number;
  maxAmountCents?: number;
  startDate?: string;
  endDate?: string;
}

export interface PurchasePaginationParams {
  page: number;
  pageSize: number;
}

function parseOptionalCategoryIdParam(
  searchParams: URLSearchParams,
): ValidationResult<number | undefined> {
  const rawCategoryId = searchParams.get("categoryId");
  if (rawCategoryId === null || rawCategoryId === "") {
    return { ok: true, data: undefined };
  }
  const trimmed = rawCategoryId.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    return { ok: false, error: "分类 ID 参数无效" };
  }
  const parsedId = Number(trimmed);
  if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
    return { ok: false, error: "分类 ID 参数无效" };
  }
  return { ok: true, data: parsedId };
}

function parseOptionalDateParam(
  searchParams: URLSearchParams,
  paramName: string,
  label: string,
): ValidationResult<string | undefined> {
  const raw = searchParams.get(paramName);
  if (raw === null || raw.trim() === "") {
    return { ok: true, data: undefined };
  }
  const trimmed = raw.trim();
  if (!isValidDateString(trimmed)) {
    return { ok: false, error: `${label}格式无效，应为 YYYY-MM-DD` };
  }
  return { ok: true, data: trimmed };
}

function parseOptionalAmountParam(
  searchParams: URLSearchParams,
  paramName: string,
  label: string,
): ValidationResult<number | undefined> {
  const raw = searchParams.get(paramName);
  if (raw === null || raw.trim() === "") {
    return { ok: true, data: undefined };
  }
  const cents = parseYuanToCents(raw.trim());
  if (cents === null || cents < 0 || cents > MAX_AMOUNT_CENTS) {
    return { ok: false, error: `${label}无效，请输入 0 至 100,000,000.00 的金额（最多两位小数）` };
  }
  return { ok: true, data: cents };
}

export function parseMonthQueryParam(
  searchParams: URLSearchParams,
): ValidationResult<{ month?: string }> {
  const rawMonth = searchParams.get("month");
  if (rawMonth === null || rawMonth === "") {
    return { ok: true, data: { month: undefined } };
  }
  const trimmed = rawMonth.trim();
  if (!isValidYearMonth(trimmed)) {
    return { ok: false, error: "月份参数格式无效，应为 YYYY-MM" };
  }
  return { ok: true, data: { month: trimmed } };
}

function parseOptionalFilterTextParam(
  searchParams: URLSearchParams,
  paramName: string,
  label: string,
): ValidationResult<string | undefined> {
  const raw = searchParams.get(paramName);
  if (raw === null) {
    return { ok: true, data: undefined };
  }
  if (hasNulByte(raw)) {
    return { ok: false, error: `${label}筛选参数包含无效字符` };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, data: undefined };
  }
  if (trimmed.length > MAX_FILTER_TEXT_LENGTH) {
    return {
      ok: false,
      error: `${label}筛选参数长度不能超过 ${MAX_FILTER_TEXT_LENGTH} 个字符`,
    };
  }
  return { ok: true, data: trimmed };
}

export function parsePurchaseFilterParams(
  searchParams: URLSearchParams,
): ValidationResult<PurchaseFilterParams> {
  const monthResult = parseMonthQueryParam(searchParams);
  if (!monthResult.ok) {
    return monthResult;
  }

  const categoryResult = parseOptionalCategoryIdParam(searchParams);
  if (!categoryResult.ok) {
    return categoryResult;
  }

  const minAmountResult = parseOptionalAmountParam(searchParams, "minAmount", "最小金额");
  if (!minAmountResult.ok) {
    return minAmountResult;
  }
  const maxAmountResult = parseOptionalAmountParam(searchParams, "maxAmount", "最大金额");
  if (!maxAmountResult.ok) {
    return maxAmountResult;
  }
  if (
    minAmountResult.data !== undefined &&
    maxAmountResult.data !== undefined &&
    minAmountResult.data > maxAmountResult.data
  ) {
    return { ok: false, error: "最小金额不能大于最大金额" };
  }

  const startDateResult = parseOptionalDateParam(searchParams, "startDate", "开始日期");
  if (!startDateResult.ok) {
    return startDateResult;
  }
  const endDateResult = parseOptionalDateParam(searchParams, "endDate", "结束日期");
  if (!endDateResult.ok) {
    return endDateResult;
  }
  if (
    startDateResult.data !== undefined &&
    endDateResult.data !== undefined &&
    startDateResult.data > endDateResult.data
  ) {
    return { ok: false, error: "开始日期不能晚于结束日期" };
  }

  const providerResult = parseOptionalFilterTextParam(searchParams, "provider", "服务商");
  if (!providerResult.ok) return providerResult;
  const paymentMethodResult = parseOptionalFilterTextParam(searchParams, "paymentMethod", "支付方式");
  if (!paymentMethodResult.ok) return paymentMethodResult;
  const searchResult = parseOptionalFilterTextParam(searchParams, "search", "搜索");
  if (!searchResult.ok) return searchResult;
  const noteResult = parseOptionalFilterTextParam(searchParams, "note", "备注");
  if (!noteResult.ok) return noteResult;

  return {
    ok: true,
    data: {
      month: monthResult.data.month,
      categoryId: categoryResult.data,
      provider: providerResult.data,
      paymentMethod: paymentMethodResult.data,
      search: searchResult.data,
      note: noteResult.data,
      minAmountCents: minAmountResult.data,
      maxAmountCents: maxAmountResult.data,
      startDate: startDateResult.data,
      endDate: endDateResult.data,
    },
  };
}

export function parsePurchasePaginationParams(
  searchParams: URLSearchParams,
): ValidationResult<PurchasePaginationParams> {
  const rawPage = searchParams.get("page");
  let page = 1;
  if (rawPage !== null && rawPage.trim() !== "") {
    const trimmed = rawPage.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      return { ok: false, error: "页码参数无效" };
    }
    const parsedPage = Number(trimmed);
    if (!Number.isSafeInteger(parsedPage) || parsedPage < 1) {
      return { ok: false, error: "页码参数无效" };
    }
    page = parsedPage;
  }

  const rawPageSize = searchParams.get("pageSize");
  let pageSize = DEFAULT_PURCHASE_PAGE_SIZE;
  if (rawPageSize !== null && rawPageSize.trim() !== "") {
    const trimmed = rawPageSize.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      return { ok: false, error: "每页条数参数无效" };
    }
    const parsedSize = Number(trimmed);
    if (
      !Number.isSafeInteger(parsedSize) ||
      parsedSize < 1 ||
      parsedSize > MAX_PURCHASE_PAGE_SIZE
    ) {
      return {
        ok: false,
        error: `每页条数须为 1 至 ${MAX_PURCHASE_PAGE_SIZE} 之间的整数`,
      };
    }
    pageSize = parsedSize;
  }

  return { ok: true, data: { page, pageSize } };
}

export interface SubscriptionFilterParams {
  provider?: string;
  categoryId?: number;
  search?: string;
  status?: ExtendedSubscriptionStatusFilter;
}

export function parseSubscriptionFilterParams(
  searchParams: URLSearchParams,
): ValidationResult<SubscriptionFilterParams> {
  const rawStatus = searchParams.get("status");
  let status: ExtendedSubscriptionStatusFilter | undefined;
  if (rawStatus !== null && rawStatus !== "") {
    const trimmed = rawStatus.trim();
    if (!EXTENDED_SUBSCRIPTION_STATUS_FILTERS.includes(trimmed as ExtendedSubscriptionStatusFilter)) {
      return { ok: false, error: "订阅状态筛选参数无效" };
    }
    status = trimmed as ExtendedSubscriptionStatusFilter;
  }

  const categoryResult = parseOptionalCategoryIdParam(searchParams);
  if (!categoryResult.ok) {
    return categoryResult;
  }

  const providerResult = parseOptionalFilterTextParam(searchParams, "provider", "服务商");
  if (!providerResult.ok) return providerResult;
  const searchResult = parseOptionalFilterTextParam(searchParams, "search", "搜索");
  if (!searchResult.ok) return searchResult;

  return {
    ok: true,
    data: {
      provider: providerResult.data,
      categoryId: categoryResult.data,
      search: searchResult.data,
      status,
    },
  };
}

export type BatchPayload =
  | { action: "updateCategory"; ids: number[]; categoryId: number }
  | { action: "delete"; ids: number[]; confirm: boolean };

export function validateBatchPayload(raw: unknown): ValidationResult<BatchPayload> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "请求体格式无效" };
  }

  const { action, ids } = raw;
  if (action !== "updateCategory" && action !== "delete") {
    return { ok: false, error: "不支持的批量操作类型" };
  }

  if (!Array.isArray(ids) || ids.length === 0) {
    return { ok: false, error: "请至少选择一条记录" };
  }

  const seen = new Set<number>();
  const uniqueIds: number[] = [];
  for (const item of ids) {
    if (typeof item !== "number" || !Number.isSafeInteger(item) || item <= 0) {
      return { ok: false, error: "选中记录 ID 列表包含无效值" };
    }
    if (!seen.has(item)) {
      seen.add(item);
      uniqueIds.push(item);
    }
  }

  if (uniqueIds.length > MAX_BATCH_IDS) {
    return { ok: false, error: `单次批量操作最多支持 ${MAX_BATCH_IDS} 条记录` };
  }

  if (action === "updateCategory") {
    const { categoryId } = raw;
    if (
      typeof categoryId !== "number" ||
      !Number.isSafeInteger(categoryId) ||
      categoryId <= 0
    ) {
      return { ok: false, error: "请选择有效的目标分类" };
    }
    return {
      ok: true,
      data: { action: "updateCategory", ids: uniqueIds, categoryId },
    };
  }

  if (raw.confirm !== undefined && typeof raw.confirm !== "boolean") {
    return { ok: false, error: "confirm 参数须为布尔值" };
  }

  return {
    ok: true,
    data: {
      action: "delete",
      ids: uniqueIds,
      confirm: raw.confirm === true,
    },
  };
}

export function buildSafeCsvFilename(prefix: string, suffix: string): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, "") || "export";
  const safeSuffix = suffix.replace(/[^A-Za-z0-9_-]/g, "") || "data";
  return `${safePrefix}-${safeSuffix}.csv`;
}

export const MIN_SUPPORTED_YEAR = 1970;
export const MAX_SUPPORTED_YEAR = 2100;

export const DASHBOARD_PRESETS = [
  "this_month",
  "last_month",
  "this_year",
  "last_year",
  "last_12_months",
  "custom",
] as const;

export type DashboardPresetParam = (typeof DASHBOARD_PRESETS)[number];

export interface DashboardQueryParams {
  preset?: DashboardPresetParam;
  month?: string;
  from?: string;
  to?: string;
}

function isSupportedYear(year: number): boolean {
  return Number.isInteger(year) && year >= MIN_SUPPORTED_YEAR && year <= MAX_SUPPORTED_YEAR;
}

export function parseDashboardQueryParams(
  searchParams: URLSearchParams,
): ValidationResult<DashboardQueryParams> {
  const rawPreset = searchParams.get("preset")?.trim() || undefined;
  const rawMonth = searchParams.get("month")?.trim() || undefined;
  const rawFrom = searchParams.get("from")?.trim() || undefined;
  const rawTo = searchParams.get("to")?.trim() || undefined;

  if (rawPreset && !DASHBOARD_PRESETS.includes(rawPreset as DashboardPresetParam)) {
    return { ok: false, error: "时间范围预设参数无效" };
  }
  const preset = rawPreset as DashboardPresetParam | undefined;

  if (rawFrom !== undefined || rawTo !== undefined || preset === "custom") {
    if (preset && preset !== "custom") {
      return { ok: false, error: "预设时间范围不能与自定义起止日期同时使用" };
    }
    if (!rawFrom || !rawTo) {
      return { ok: false, error: "自定义时间范围必须同时提供开始日期和结束日期" };
    }
    if (!isValidDateString(rawFrom) || !isValidDateString(rawTo)) {
      return { ok: false, error: "自定义日期格式无效，应为 YYYY-MM-DD" };
    }
    if (!isSupportedYear(Number(rawFrom.slice(0, 4))) || !isSupportedYear(Number(rawTo.slice(0, 4)))) {
      return { ok: false, error: `日期年份须在 ${MIN_SUPPORTED_YEAR} 至 ${MAX_SUPPORTED_YEAR} 之间` };
    }
    if (rawFrom > rawTo) {
      return { ok: false, error: "开始日期不能晚于结束日期" };
    }
    return { ok: true, data: { preset: "custom", from: rawFrom, to: rawTo } };
  }

  if (preset) {
    return { ok: true, data: { preset } };
  }

  if (rawMonth !== undefined) {
    if (!isValidYearMonth(rawMonth) || !isSupportedYear(Number(rawMonth.slice(0, 4)))) {
      return { ok: false, error: "月份参数格式无效，应为 YYYY-MM" };
    }
    return { ok: true, data: { month: rawMonth } };
  }

  return { ok: true, data: { preset: "this_month" } };
}

export function parseYearQueryParam(
  searchParams: URLSearchParams,
): ValidationResult<{ year: number }> {
  const rawYear = searchParams.get("year");
  if (rawYear === null || rawYear.trim() === "") {
    return { ok: true, data: { year: Number(getTodayDateString().slice(0, 4)) } };
  }
  const trimmed = rawYear.trim();
  if (!/^\d{4}$/.test(trimmed)) {
    return { ok: false, error: "年份参数格式无效，应为 4 位年份（如 2026）" };
  }
  const year = Number(trimmed);
  if (!isSupportedYear(year)) {
    return { ok: false, error: `年份须在 ${MIN_SUPPORTED_YEAR} 至 ${MAX_SUPPORTED_YEAR} 之间` };
  }
  return { ok: true, data: { year } };
}

export interface BudgetPayload {
  categoryId: number | null;
  month: string | null;
  amountCents: number;
}

export interface BudgetBatchItem {
  categoryId: number | null;
  amountCents: number | null;
}

export interface BudgetBatchPayload {
  month: string | null;
  items: BudgetBatchItem[];
}

function parseBudgetCategoryId(raw: unknown): ValidationResult<number | null> {
  if (raw === undefined || raw === null) {
    return { ok: true, data: null };
  }
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0) {
    return { ok: false, error: "预算分类 ID 无效" };
  }
  return { ok: true, data: raw };
}

function parseBudgetMonth(raw: unknown): ValidationResult<string | null> {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, data: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: "预算月份格式无效，应为 YYYY-MM" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, data: null };
  }
  if (!isValidYearMonth(trimmed) || !isSupportedYear(Number(trimmed.slice(0, 4)))) {
    return { ok: false, error: "预算月份格式无效，应为 YYYY-MM" };
  }
  return { ok: true, data: trimmed };
}

export function validateBudgetPayload(raw: unknown): ValidationResult<BudgetPayload> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "请求体格式无效" };
  }

  const categoryRes = parseBudgetCategoryId(raw.categoryId);
  if (!categoryRes.ok) return categoryRes;

  const monthRes = parseBudgetMonth(raw.month);
  if (!monthRes.ok) return monthRes;

  const amountCents = resolveAmountCents(raw);
  if (!isValidAmountCents(amountCents)) {
    return { ok: false, error: "请输入大于 0 且不超过 100,000,000.00 的预算金额（最多两位小数）" };
  }

  return {
    ok: true,
    data: {
      categoryId: categoryRes.data,
      month: monthRes.data,
      amountCents,
    },
  };
}

export function validateBudgetBatchPayload(raw: unknown): ValidationResult<BudgetBatchPayload> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "请求体格式无效" };
  }

  const monthRes = parseBudgetMonth(raw.month);
  if (!monthRes.ok) return monthRes;

  if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > 500) {
    return { ok: false, error: "预算明细列表必须包含至少一项记录" };
  }

  const seenScopes = new Set<string>();
  const items: BudgetBatchItem[] = [];

  for (const entry of raw.items) {
    if (!isPlainRecord(entry)) {
      return { ok: false, error: "预算明细项格式无效" };
    }
    const categoryRes = parseBudgetCategoryId(entry.categoryId);
    if (!categoryRes.ok) return categoryRes;

    const scopeKey = categoryRes.data === null ? "total" : String(categoryRes.data);
    if (seenScopes.has(scopeKey)) {
      return { ok: false, error: "预算明细中包含重复的预算分类" };
    }
    seenScopes.add(scopeKey);

    const isCleared =
      entry.amountCents === null ||
      (entry.amountCents === undefined &&
        ((typeof entry.amountYuan === "string" && entry.amountYuan.trim() === "") ||
          entry.amountYuan === null ||
          (typeof entry.amount === "string" && entry.amount.trim() === "") ||
          entry.amount === null));

    if (isCleared) {
      items.push({ categoryId: categoryRes.data, amountCents: null });
      continue;
    }

    const amountCents = resolveAmountCents(entry);
    if (!isValidAmountCents(amountCents)) {
      return { ok: false, error: "请输入大于 0 且不超过 100,000,000.00 的预算金额（最多两位小数）" };
    }
    items.push({ categoryId: categoryRes.data, amountCents });
  }

  return {
    ok: true,
    data: {
      month: monthRes.data,
      items,
    },
  };
}

export function searchParamsRecordToUrlSearchParams(
  record: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string") {
      params.set(key, value);
    } else if (Array.isArray(value) && value.length > 0 && typeof value[0] === "string") {
      params.set(key, value[0]);
    }
  }
  return params;
}
