import {
  PURCHASE_CSV_HEADERS,
  SUBSCRIPTION_CSV_HEADERS,
  unneutralizeCsvFormula,
} from "@/lib/csv";
import type { BillingCycle, SubscriptionStatus } from "@/lib/finance";

export type CsvSourceType = "finance-purchases" | "finance-subscriptions" | "generic";
export type CsvImportTargetType = "purchase" | "subscription";

export type GenericCsvField =
  | "name"
  | "amount"
  | "date"
  | "category"
  | "channel"
  | "provider"
  | "currency"
  | "originalAmount"
  | "amountCny"
  | "paymentMethod"
  | "note";

export type ColumnMapping = Partial<Record<GenericCsvField, number | null>>;

export const GENERIC_CSV_FIELD_DEFS: ReadonlyArray<{
  field: GenericCsvField;
  label: string;
  required?: boolean;
  hint?: string;
}> = [
  { field: "name", label: "名称", required: true },
  { field: "amount", label: "金额", hint: "与“实付人民币”至少映射一项" },
  { field: "date", label: "日期", required: true },
  { field: "category", label: "分类" },
  { field: "channel", label: "渠道" },
  { field: "provider", label: "服务商" },
  { field: "currency", label: "币种" },
  { field: "originalAmount", label: "原币金额" },
  { field: "amountCny", label: "实付人民币", hint: "非空时优先作为人民币金额" },
  { field: "paymentMethod", label: "支付方式" },
  { field: "note", label: "备注" },
];

const LEGACY_PURCHASE_HEADERS = ["名称", "金额(元)", "分类", "日期", "购买渠道", "备注"] as const;
const LEGACY_SUBSCRIPTION_HEADERS_V1 = [
  "名称",
  "金额(元)",
  "周期",
  "开始日期",
  "下次扣费日",
  "状态",
  "分类",
  "备注",
] as const;

function headersMatchExact(headers: string[], expected: readonly string[]): boolean {
  return headers.length === expected.length && expected.every((h, idx) => headers[idx] === h);
}

function headersMatchPrefix(
  headers: string[],
  requiredPrefix: readonly string[],
  fullHeaders: readonly string[],
): boolean {
  if (headers.length < requiredPrefix.length || headers.length > fullHeaders.length) {
    return false;
  }
  return headers.every((h, idx) => {
    if (idx < requiredPrefix.length) {
      return h === requiredPrefix[idx] || h === fullHeaders[idx];
    }
    return h === fullHeaders[idx];
  });
}

export function detectCsvSource(headers: string[]): CsvSourceType {
  if (
    headersMatchExact(headers, PURCHASE_CSV_HEADERS) ||
    headersMatchExact(headers, LEGACY_PURCHASE_HEADERS)
  ) {
    return "finance-purchases";
  }

  if (
    headersMatchExact(headers, SUBSCRIPTION_CSV_HEADERS) ||
    headersMatchPrefix(headers, LEGACY_SUBSCRIPTION_HEADERS_V1, SUBSCRIPTION_CSV_HEADERS)
  ) {
    return "finance-subscriptions";
  }

  return "generic";
}

const GENERIC_HEADER_ALIASES: Record<GenericCsvField, readonly string[]> = {
  name: ["名称", "商品名称", "商品名", "交易名称", "项目", "摘要", "name", "title"],
  amountCny: ["实付人民币", "人民币金额", "实付金额", "amountcny", "cny"],
  amount: ["金额", "金额(元)", "消费金额", "支出金额", "交易金额", "amount"],
  date: ["日期", "交易时间", "购买日期", "消费日期", "交易日期", "记账时间", "时间", "date", "purchasedate"],
  category: ["分类", "类别", "消费分类", "category"],
  channel: ["渠道", "购买渠道", "平台", "channel"],
  provider: ["服务商", "厂家", "商家", "商户", "交易对方", "provider"],
  currency: ["币种", "货币", "currency"],
  originalAmount: ["原币金额", "原币", "originalamount"],
  paymentMethod: ["支付方式", "付款方式", "paymentmethod"],
  note: ["备注", "说明", "描述", "note"],
};

export function guessGenericColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const usedCols = new Set<number>();
  const normalized = headers.map((h) => h.trim().toLowerCase());

  for (const { field } of GENERIC_CSV_FIELD_DEFS) {
    const aliases = GENERIC_HEADER_ALIASES[field];
    const idx = normalized.findIndex(
      (h, colIdx) => !usedCols.has(colIdx) && aliases.includes(h),
    );
    if (idx !== -1) {
      mapping[field] = idx;
      usedCols.add(idx);
    }
  }
  return mapping;
}

export function buildPurchaseExportMapping(headers: string[]): ColumnMapping {
  const indexOf = (label: string) => {
    const idx = headers.indexOf(label);
    return idx >= 0 ? idx : null;
  };
  return {
    name: indexOf("名称"),
    amountCny: indexOf("金额(元)"),
    category: indexOf("分类"),
    date: indexOf("日期"),
    channel: indexOf("购买渠道"),
    note: indexOf("备注"),
    provider: indexOf("服务商"),
    currency: indexOf("币种"),
    originalAmount: indexOf("原币金额"),
    paymentMethod: indexOf("支付方式"),
  };
}

export function sanitizeColumnMapping(
  headers: string[],
  rawMapping?: ColumnMapping,
): ColumnMapping {
  if (!rawMapping) {
    return {};
  }
  const clean: ColumnMapping = {};
  for (const { field } of GENERIC_CSV_FIELD_DEFS) {
    const idx = rawMapping[field];
    if (typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < headers.length) {
      clean[field] = idx;
    } else if (idx === null) {
      clean[field] = null;
    }
  }
  return clean;
}

/**
 * Preserves existing column mappings by matching header names when switching encoding,
 * falling back to guessed mappings only for columns whose headers changed.
 */
export function preserveColumnMappingForHeaders(params: {
  prevMapping?: ColumnMapping;
  prevHeaders?: string[];
  nextHeaders: string[];
  guessedMapping: ColumnMapping;
}): ColumnMapping {
  const { prevMapping, prevHeaders, nextHeaders, guessedMapping } = params;
  if (!prevMapping || !prevHeaders) {
    return guessedMapping;
  }

  const headersIdentical =
    prevHeaders.length === nextHeaders.length &&
    prevHeaders.every((h, idx) => h.trim() === nextHeaders[idx]?.trim());
  if (headersIdentical) {
    return sanitizeColumnMapping(nextHeaders, prevMapping);
  }

  const merged: ColumnMapping = {};
  const usedCols = new Set<number>();

  for (const { field } of GENERIC_CSV_FIELD_DEFS) {
    const prevIdx = prevMapping[field];
    if (typeof prevIdx !== "number" || prevIdx < 0 || prevIdx >= prevHeaders.length) {
      continue;
    }
    const oldHeader = prevHeaders[prevIdx]?.trim();
    if (!oldHeader) continue;

    if (nextHeaders[prevIdx]?.trim() === oldHeader && !usedCols.has(prevIdx)) {
      merged[field] = prevIdx;
      usedCols.add(prevIdx);
      continue;
    }
    const foundIdx = nextHeaders.findIndex(
      (h, idx) => !usedCols.has(idx) && h.trim() === oldHeader,
    );
    if (foundIdx !== -1) {
      merged[field] = foundIdx;
      usedCols.add(foundIdx);
    }
  }

  for (const { field } of GENERIC_CSV_FIELD_DEFS) {
    if (merged[field] !== undefined) continue;
    const guessedIdx = guessedMapping[field];
    if (typeof guessedIdx === "number" && !usedCols.has(guessedIdx)) {
      merged[field] = guessedIdx;
      usedCols.add(guessedIdx);
    }
  }

  return merged;
}

export function readMappedCell(
  cells: string[],
  colIndex: number | null | undefined,
  unneutralize: boolean,
): string {
  if (typeof colIndex !== "number" || colIndex < 0 || colIndex >= cells.length) {
    return "";
  }
  const raw = cells[colIndex] ?? "";
  return unneutralize ? unneutralizeCsvFormula(raw) : raw;
}

export function parseBillingCycleText(
  raw: string,
): { ok: true; billingCycle: BillingCycle; intervalMonths?: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const map: Record<string, BillingCycle> = {
    月付: "monthly",
    monthly: "monthly",
    年付: "yearly",
    yearly: "yearly",
    周付: "weekly",
    weekly: "weekly",
    季付: "quarterly",
    quarterly: "quarterly",
  };
  const direct = map[trimmed.toLowerCase()] ?? map[trimmed];
  if (direct) {
    return { ok: true, billingCycle: direct };
  }
  const customMatch = /^每\s*(-?\d+)\s*个月$/.exec(trimmed);
  if (customMatch) {
    const months = Number(customMatch[1]);
    if (!Number.isInteger(months) || months < 1 || months > 1200) {
      return { ok: false, error: "自定义周期须为 1 至 1200 个整月" };
    }
    return { ok: true, billingCycle: "custom", intervalMonths: months };
  }
  return { ok: false, error: "扣费周期无效" };
}

export function parseSubscriptionStatusText(
  raw: string,
): { ok: true; status: SubscriptionStatus } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed || ["在用", "已到期", "待试用", "试用中", "active"].includes(trimmed.toLowerCase())) {
    return { ok: true, status: "active" };
  }
  if (trimmed === "已取消" || trimmed.toLowerCase() === "cancelled") {
    return { ok: true, status: "cancelled" };
  }
  return { ok: false, error: "订阅状态必须为在用或已取消" };
}

export function parseAutoRenewText(
  raw: string,
): { ok: true; autoRenew: boolean } | { ok: false; error: string } {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === "是" || trimmed === "true" || trimmed === "1" || trimmed === "yes") {
    return { ok: true, autoRenew: true };
  }
  if (trimmed === "否" || trimmed === "false" || trimmed === "0" || trimmed === "no") {
    return { ok: true, autoRenew: false };
  }
  return { ok: false, error: "自动续费须为是/否或布尔值" };
}
