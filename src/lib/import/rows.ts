import { isValidDateString, type BillingCycle, type SubscriptionStatus } from "@/lib/finance";
import { validateCategoryPayload, validatePurchasePayload, validateSubscriptionPayload, type PurchasePayload, type SubscriptionPayload } from "@/lib/validation";
import { normalizeCsvDate, parseCsvAmount } from "./amount";
import {
  parseAutoRenewText,
  parseBillingCycleText,
  parseSubscriptionStatusText,
  readMappedCell,
  type ColumnMapping,
} from "./mapping";

export type CategoryAction = "create" | "fallback";
export type CsvRowStatus = "ready" | "duplicate" | "refund" | "error";

export interface DuplicateMatchInfo {
  id: number;
  name: string;
  date: string;
  amountCents: number;
}

export interface EvaluatedCsvRow {
  rowNumber: number;
  status: CsvRowStatus;
  name: string;
  rawAmount: string;
  amountCents: number | null;
  currency: string;
  originalAmountCents: number | null;
  date: string;
  nextBillingDate?: string;
  billingCycle?: BillingCycle;
  intervalMonths?: number;
  subscriptionStatus?: SubscriptionStatus;
  autoRenew?: boolean;
  trialEndDate?: string | null;
  channel?: string;
  provider: string;
  paymentMethod: string;
  note: string;
  rawCategory: string;
  resolvedCategoryName: string;
  categoryResolution: "matched" | "create" | "fallback";
  error?: string;
  duplicateMatch?: DuplicateMatchInfo;
  forceImport?: boolean;
  purchasePayload?: Omit<PurchasePayload, "categoryId">;
  subscriptionPayload?: Omit<SubscriptionPayload, "categoryId">;
}

function formatRefundDisplayAmount(
  cnyIsRefund: boolean,
  rawCny: string,
  rawOriginal: string,
  currency: string,
): string {
  if (cnyIsRefund) {
    return rawCny;
  }
  return rawOriginal ? `${currency} ${rawOriginal}` : rawCny;
}

export interface CategoryResolverContext {
  categoryByName: Map<string, { id: number; name: string; color: string }>;
  fallbackCategoryId: number;
  fallbackCategoryName: string;
  categoryActions: ReadonlyMap<string, CategoryAction>;
  unmatchedCounts: Map<string, number>;
}

function resolveRowCategory(
  rawCategory: string,
  ctx: CategoryResolverContext,
):
  | {
      ok: true;
      categoryIdForValidation: number;
      resolvedCategoryName: string;
      categoryResolution: "matched" | "create" | "fallback";
    }
  | { ok: false; error: string; resolvedCategoryName: string; categoryResolution: "create" } {
  const trimmed = rawCategory.trim();
  if (!trimmed) {
    return {
      ok: true,
      categoryIdForValidation: ctx.fallbackCategoryId,
      resolvedCategoryName: ctx.fallbackCategoryName,
      categoryResolution: "matched",
    };
  }

  const existing = ctx.categoryByName.get(trimmed);
  if (existing) {
    return {
      ok: true,
      categoryIdForValidation: existing.id,
      resolvedCategoryName: existing.name,
      categoryResolution: "matched",
    };
  }

  ctx.unmatchedCounts.set(trimmed, (ctx.unmatchedCounts.get(trimmed) ?? 0) + 1);
  const action = ctx.categoryActions.get(trimmed) ?? "fallback";
  if (action === "create") {
    const validCat = validateCategoryPayload({ name: trimmed });
    if (!validCat.ok) {
      return {
        ok: false,
        error: validCat.error,
        resolvedCategoryName: trimmed,
        categoryResolution: "create",
      };
    }
    return {
      ok: true,
      categoryIdForValidation: ctx.fallbackCategoryId,
      resolvedCategoryName: trimmed,
      categoryResolution: "create",
    };
  }

  return {
    ok: true,
    categoryIdForValidation: ctx.fallbackCategoryId,
    resolvedCategoryName: ctx.fallbackCategoryName,
    categoryResolution: "fallback",
  };
}

export function evaluatePurchaseRow(params: {
  rowNumber: number;
  cells: string[];
  mapping: ColumnMapping;
  unneutralize: boolean;
  categoryCtx: CategoryResolverContext;
  duplicates: Map<string, DuplicateMatchInfo>;
  forceImportSet: Set<number>;
  forceImportAllDuplicates: boolean;
}): EvaluatedCsvRow {
  const { rowNumber, cells, mapping, unneutralize, categoryCtx, duplicates } = params;
  const read = (field: keyof ColumnMapping) => readMappedCell(cells, mapping[field], unneutralize);

  const name = read("name").trim();
  const rawCny = read("amountCny").trim() || read("amount").trim();
  const rawOriginal = read("originalAmount").trim();
  const rawCurrency = read("currency").trim();
  const currency = rawCurrency ? rawCurrency.toUpperCase() : "CNY";
  const date = normalizeCsvDate(read("date"));
  const channel = read("channel").trim();
  const provider = read("provider").trim();
  const paymentMethod = read("paymentMethod").trim();
  const note = read("note").trim();
  const rawCategory = read("category").trim();

  const cnyParsed = parseCsvAmount(rawCny);
  const origParsed = currency !== "CNY" ? parseCsvAmount(rawOriginal) : null;

  if (cnyParsed.kind === "refund" || origParsed?.kind === "refund") {
    return {
      rowNumber,
      status: "refund",
      name,
      rawAmount: formatRefundDisplayAmount(
        cnyParsed.kind === "refund",
        rawCny,
        rawOriginal,
        currency,
      ),
      amountCents: cnyParsed.kind === "refund" ? cnyParsed.cents : null,
      currency,
      originalAmountCents: origParsed?.kind === "refund" ? origParsed.cents : null,
      date,
      channel,
      provider,
      paymentMethod,
      note,
      rawCategory,
      resolvedCategoryName: rawCategory || categoryCtx.fallbackCategoryName,
      categoryResolution: "fallback",
    };
  }

  const catRes = resolveRowCategory(rawCategory, categoryCtx);
  if (!catRes.ok) {
    return {
      rowNumber,
      status: "error",
      name,
      rawAmount: rawCny,
      amountCents: cnyParsed.kind === "positive" ? cnyParsed.cents : null,
      currency,
      originalAmountCents: origParsed?.kind === "positive" ? origParsed.cents : null,
      date,
      channel,
      provider,
      paymentMethod,
      note,
      rawCategory,
      resolvedCategoryName: catRes.resolvedCategoryName,
      categoryResolution: catRes.categoryResolution,
      error: catRes.error,
    };
  }

  const amountStr =
    cnyParsed.kind === "positive" || cnyParsed.kind === "zero" ? cnyParsed.cleanedNumber : rawCny;
  const origStr =
    origParsed && (origParsed.kind === "positive" || origParsed.kind === "zero")
      ? origParsed.cleanedNumber
      : rawOriginal;

  const validated = validatePurchasePayload({
    name,
    amount: amountStr,
    currency,
    originalAmount: currency === "CNY" ? undefined : origStr,
    categoryId: catRes.categoryIdForValidation,
    purchaseDate: date,
    channel,
    provider,
    paymentMethod,
    note,
  });

  if (!validated.ok) {
    return {
      rowNumber,
      status: "error",
      name,
      rawAmount: rawCny,
      amountCents: cnyParsed.kind === "positive" ? cnyParsed.cents : null,
      currency,
      originalAmountCents: origParsed?.kind === "positive" ? origParsed.cents : null,
      date,
      channel,
      provider,
      paymentMethod,
      note,
      rawCategory,
      resolvedCategoryName: catRes.resolvedCategoryName,
      categoryResolution: catRes.categoryResolution,
      error: validated.error,
    };
  }

  const dupKey = `${validated.data.purchaseDate}\0${validated.data.amountCents}\0${validated.data.name}`;
  const duplicateMatch = duplicates.get(dupKey);
  const { categoryId: _ignoredCategoryId, ...restPayload } = validated.data;
  void _ignoredCategoryId;

  return {
    rowNumber,
    status: duplicateMatch ? "duplicate" : "ready",
    name: validated.data.name,
    rawAmount: rawCny,
    amountCents: validated.data.amountCents,
    currency: validated.data.currency,
    originalAmountCents: validated.data.originalAmountCents,
    date: validated.data.purchaseDate,
    channel: validated.data.channel,
    provider: validated.data.provider,
    paymentMethod: validated.data.paymentMethod,
    note: validated.data.note,
    rawCategory,
    resolvedCategoryName: catRes.resolvedCategoryName,
    categoryResolution: catRes.categoryResolution,
    duplicateMatch,
    forceImport: duplicateMatch
      ? params.forceImportAllDuplicates || params.forceImportSet.has(rowNumber)
      : undefined,
    purchasePayload: restPayload,
  };
}

export function evaluateSubscriptionRow(params: {
  rowNumber: number;
  cells: string[];
  headerIndex: Map<string, number>;
  categoryCtx: CategoryResolverContext;
  duplicates: Map<string, DuplicateMatchInfo>;
  forceImportSet: Set<number>;
  forceImportAllDuplicates: boolean;
}): EvaluatedCsvRow {
  const { rowNumber, cells, headerIndex, categoryCtx, duplicates } = params;
  const col = (name: string) => readMappedCell(cells, headerIndex.get(name), true).trim();

  const name = col("名称");
  const rawCny = col("金额(元)");
  const rawCycle = col("周期");
  const startDate = normalizeCsvDate(col("开始日期"));
  const rawNextDate = col("下次扣费日/到期日") || col("下次扣费日");
  const nextBillingDate = rawNextDate ? normalizeCsvDate(rawNextDate) : "";
  const rawStatus = col("状态");
  const rawCategory = col("分类");
  const note = col("备注");
  const provider = col("服务商");
  const rawCurrency = col("币种");
  const currency = rawCurrency ? rawCurrency.toUpperCase() : "CNY";
  const rawOriginal = col("原币金额");
  const paymentMethod = col("支付方式");
  const rawAutoRenew = col("自动续费");
  const rawTrialEnd = col("试用截止日");
  const trialEndDate = rawTrialEnd ? normalizeCsvDate(rawTrialEnd) : null;

  const cnyParsed = parseCsvAmount(rawCny);
  const origParsed = currency !== "CNY" ? parseCsvAmount(rawOriginal) : null;

  if (cnyParsed.kind === "refund" || origParsed?.kind === "refund") {
    return {
      rowNumber,
      status: "refund",
      name,
      rawAmount: formatRefundDisplayAmount(
        cnyParsed.kind === "refund",
        rawCny,
        rawOriginal,
        currency,
      ),
      amountCents: cnyParsed.kind === "refund" ? cnyParsed.cents : null,
      currency,
      originalAmountCents: origParsed?.kind === "refund" ? origParsed.cents : null,
      date: startDate,
      nextBillingDate,
      provider,
      paymentMethod,
      note,
      rawCategory,
      resolvedCategoryName: rawCategory || categoryCtx.fallbackCategoryName,
      categoryResolution: "fallback",
    };
  }

  const catRes = resolveRowCategory(rawCategory, categoryCtx);
  const buildError = (error: string, resName = catRes.resolvedCategoryName, resMode = catRes.categoryResolution): EvaluatedCsvRow => ({
    rowNumber,
    status: "error",
    name,
    rawAmount: rawCny,
    amountCents: cnyParsed.kind === "positive" ? cnyParsed.cents : null,
    currency,
    originalAmountCents: origParsed?.kind === "positive" ? origParsed.cents : null,
    date: startDate,
    nextBillingDate,
    provider,
    paymentMethod,
    note,
    rawCategory,
    resolvedCategoryName: resName,
    categoryResolution: resMode,
    error,
  });

  if (!catRes.ok) {
    return buildError(catRes.error, catRes.resolvedCategoryName, catRes.categoryResolution);
  }

  const cycleRes = parseBillingCycleText(rawCycle);
  if (!cycleRes.ok) return buildError(cycleRes.error);

  const statusRes = parseSubscriptionStatusText(rawStatus);
  if (!statusRes.ok) return buildError(statusRes.error);

  const autoRenewRes = parseAutoRenewText(rawAutoRenew);
  if (!autoRenewRes.ok) return buildError(autoRenewRes.error);

  const amountStr =
    cnyParsed.kind === "positive" || cnyParsed.kind === "zero" ? cnyParsed.cleanedNumber : rawCny;
  const origStr =
    origParsed && (origParsed.kind === "positive" || origParsed.kind === "zero")
      ? origParsed.cleanedNumber
      : rawOriginal;

  if (trialEndDate !== null && !isValidDateString(trialEndDate)) {
    return buildError("试用截止日无效或早于开始日期");
  }

  const validated = validateSubscriptionPayload({
    name,
    amount: amountStr,
    currency,
    originalAmount: currency === "CNY" ? undefined : origStr,
    billingCycle: cycleRes.billingCycle,
    intervalMonths: cycleRes.intervalMonths,
    startDate,
    nextBillingDate,
    status: statusRes.status,
    autoRenew: autoRenewRes.autoRenew,
    trialEndDate,
    categoryId: catRes.categoryIdForValidation,
    provider,
    paymentMethod,
    note,
  });

  if (!validated.ok) return buildError(validated.error);

  const dupKey = `${validated.data.startDate}\0${validated.data.amountCents}\0${validated.data.name}`;
  const duplicateMatch = duplicates.get(dupKey);
  const { categoryId: _ignoredCategoryId, ...restPayload } = validated.data;
  void _ignoredCategoryId;

  return {
    rowNumber,
    status: duplicateMatch ? "duplicate" : "ready",
    name: validated.data.name,
    rawAmount: rawCny,
    amountCents: validated.data.amountCents,
    currency: validated.data.currency,
    originalAmountCents: validated.data.originalAmountCents,
    date: validated.data.startDate,
    nextBillingDate: validated.data.nextBillingDate,
    billingCycle: validated.data.billingCycle,
    intervalMonths: validated.data.intervalMonths,
    subscriptionStatus: validated.data.status,
    autoRenew: validated.data.autoRenew,
    trialEndDate: validated.data.trialEndDate,
    provider: validated.data.provider,
    paymentMethod: validated.data.paymentMethod,
    note: validated.data.note,
    rawCategory,
    resolvedCategoryName: catRes.resolvedCategoryName,
    categoryResolution: catRes.categoryResolution,
    duplicateMatch,
    forceImport: duplicateMatch
      ? params.forceImportAllDuplicates || params.forceImportSet.has(rowNumber)
      : undefined,
    subscriptionPayload: restPayload,
  };
}
