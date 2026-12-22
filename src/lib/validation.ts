import {
  calculateNextBillingDate,
  isWholeUnitCurrency,
  isValidDateString,
  isValidYearMonth,
  parseYuanToCents,
  SUBSCRIPTION_STATUS_FILTERS,
  type BillingCycle,
  type SubscriptionStatus,
  type SubscriptionStatusFilter,
} from "./finance";

/** Maximum allowed single transaction / subscription amount: 100,000,000.00 CNY (1 亿元) */
export const MAX_AMOUNT_CENTS = 10_000_000_000;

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
  if (typeof provider !== "string" || provider.trim().length > 60) {
    return { ok: false, error: "服务商须为最多 60 个字符的文本" };
  }
  if (typeof paymentMethod !== "string" || paymentMethod.trim().length > 60) {
    return { ok: false, error: "支付方式须为最多 60 个字符的文本" };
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

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return { ok: false, error: "请填写商品名称" };
  }
  if (name.length > 120) {
    return { ok: false, error: "商品名称不能超过 120 个字符" };
  }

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

  const rawChannel = body.channel === undefined ? "" : body.channel;
  if (typeof rawChannel !== "string") {
    return { ok: false, error: "购买渠道须为文本" };
  }
  const channel = rawChannel.trim();
  if (channel.length > 60) {
    return { ok: false, error: "购买渠道不能超过 60 个字符" };
  }

  const rawNote = body.note === undefined ? "" : body.note;
  if (typeof rawNote !== "string") {
    return { ok: false, error: "备注须为文本" };
  }
  const note = rawNote.trim();
  if (note.length > 500) {
    return { ok: false, error: "备注不能超过 500 个字符" };
  }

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

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return { ok: false, error: "请填写订阅名称" };
  }
  if (name.length > 120) {
    return { ok: false, error: "订阅名称不能超过 120 个字符" };
  }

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

  const rawNote = body.note === undefined ? "" : body.note;
  if (typeof rawNote !== "string") {
    return { ok: false, error: "备注须为文本" };
  }
  const note = rawNote.trim();
  if (note.length > 500) {
    return { ok: false, error: "备注不能超过 500 个字符" };
  }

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
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return { ok: false, error: "请输入分类名称" };
  }
  if (name.length > 24) {
    return { ok: false, error: "分类名称不能超过 24 个字符" };
  }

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

export interface PurchaseFilterParams {
  month?: string;
  categoryId?: number;
  provider?: string;
  search?: string;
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

export function parsePurchaseFilterParams(
  searchParams: URLSearchParams,
): ValidationResult<PurchaseFilterParams> {
  const monthResult = parseMonthQueryParam(searchParams);
  if (!monthResult.ok) {
    return monthResult;
  }

  const rawCategoryId = searchParams.get("categoryId");
  let categoryId: number | undefined;
  if (rawCategoryId !== null && rawCategoryId !== "") {
    const trimmed = rawCategoryId.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      return { ok: false, error: "分类 ID 参数无效" };
    }
    const parsedId = Number(trimmed);
    if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
      return { ok: false, error: "分类 ID 参数无效" };
    }
    categoryId = parsedId;
  }

  const rawSearch = searchParams.get("search");
  const search = rawSearch && rawSearch.trim() ? rawSearch.trim() : undefined;

  return {
    ok: true,
    data: {
      month: monthResult.data.month,
      categoryId,
      provider: searchParams.get("provider")?.trim() || undefined,
      search,
    },
  };
}

export interface SubscriptionFilterParams {
  provider?: string;
  status?: SubscriptionStatusFilter;
}

export function parseSubscriptionFilterParams(
  searchParams: URLSearchParams,
): ValidationResult<SubscriptionFilterParams> {
  const rawStatus = searchParams.get("status");
  let status: SubscriptionStatusFilter | undefined;
  if (rawStatus !== null && rawStatus !== "") {
    const trimmed = rawStatus.trim();
    if (!SUBSCRIPTION_STATUS_FILTERS.includes(trimmed as SubscriptionStatusFilter)) {
      return { ok: false, error: "订阅状态筛选参数无效" };
    }
    status = trimmed as SubscriptionStatusFilter;
  }

  return {
    ok: true,
    data: {
      provider: searchParams.get("provider")?.trim() || undefined,
      status,
    },
  };
}

export function buildSafeCsvFilename(prefix: string, suffix: string): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, "") || "export";
  const safeSuffix = suffix.replace(/[^A-Za-z0-9_-]/g, "") || "data";
  return `${safePrefix}-${safeSuffix}.csv`;
}
