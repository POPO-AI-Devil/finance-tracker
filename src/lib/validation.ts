import {
  calculateNextBillingDate,
  isValidDateString,
  isValidYearMonth,
  parseYuanToCents,
  type BillingCycle,
  type SubscriptionStatus,
} from "./finance";

/** Maximum allowed single transaction / subscription amount: 100,000,000.00 CNY (1 亿元) */
export const MAX_AMOUNT_CENTS = 10_000_000_000;

export interface PurchasePayload {
  name: string;
  amountCents: number;
  categoryId: number;
  purchaseDate: string;
  channel: string;
  note: string;
}

export interface SubscriptionPayload {
  name: string;
  amountCents: number;
  billingCycle: BillingCycle;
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

  const amountCents = resolveAmountCents(body);
  if (!isValidAmountCents(amountCents)) {
    return {
      ok: false,
      error: "请输入大于 0 且不超过 100,000,000.00 的有效金额（最多两位小数）",
    };
  }

  const categoryId = Number(body.categoryId);
  if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
    return { ok: false, error: "请选择有效的分类" };
  }

  const purchaseDate = typeof body.purchaseDate === "string" ? body.purchaseDate.trim() : "";
  if (!isValidDateString(purchaseDate)) {
    return { ok: false, error: "请选择有效的购买日期（YYYY-MM-DD）" };
  }

  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  if (channel.length > 60) {
    return { ok: false, error: "购买渠道不能超过 60 个字符" };
  }

  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) {
    return { ok: false, error: "备注不能超过 500 个字符" };
  }

  return {
    ok: true,
    data: {
      name,
      amountCents,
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

  const amountCents = resolveAmountCents(body);
  if (!isValidAmountCents(amountCents)) {
    return {
      ok: false,
      error: "请输入大于 0 且不超过 100,000,000.00 的有效金额（最多两位小数）",
    };
  }

  const billingCycle = body.billingCycle;
  if (billingCycle !== "monthly" && billingCycle !== "yearly") {
    return { ok: false, error: "扣费周期必须为月付或年付" };
  }

  const startDate = typeof body.startDate === "string" ? body.startDate.trim() : "";
  if (!isValidDateString(startDate)) {
    return { ok: false, error: "请选择有效的开始日期（YYYY-MM-DD）" };
  }

  const rawNextBillingDate =
    typeof body.nextBillingDate === "string" ? body.nextBillingDate.trim() : "";
  const nextBillingDate = rawNextBillingDate
    ? rawNextBillingDate
    : calculateNextBillingDate(startDate, billingCycle);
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

  const categoryId = Number(body.categoryId);
  if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
    return { ok: false, error: "请选择有效的分类" };
  }

  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) {
    return { ok: false, error: "备注不能超过 500 个字符" };
  }

  return {
    ok: true,
    data: {
      name,
      amountCents,
      billingCycle,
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

  const rawColor = typeof body.color === "string" ? body.color.trim() : "#64748b";
  const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#64748b";

  return {
    ok: true,
    data: { name, color },
  };
}

export interface PurchaseFilterParams {
  month?: string;
  categoryId?: number;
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
      search,
    },
  };
}

export function buildSafeCsvFilename(prefix: string, suffix: string): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, "") || "export";
  const safeSuffix = suffix.replace(/[^A-Za-z0-9_-]/g, "") || "data";
  return `${safePrefix}-${safeSuffix}.csv`;
}
