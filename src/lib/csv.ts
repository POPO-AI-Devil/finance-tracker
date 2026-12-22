import { cycleLabel, formatOriginalAmount, subscriptionStatusLabel, formatCentsForInput, type BillingCycle, type SubscriptionStatus } from "./finance";

// Match leading Tab/CR/LF (even after C0 control chars) or leading control/whitespace [0x00-0x20|\s]* before formula chars =,+,-,@
const FORMULA_INJECTION_RE = /^(?:[\u0000-\u001f]*[\t\r\n]|[\u0000-\u0020\s]*[=+\-@])/;

export const PURCHASE_CSV_HEADERS = [
  "名称",
  "金额(元)",
  "分类",
  "日期",
  "购买渠道",
  "备注",
  "服务商",
  "币种",
  "原币金额",
  "支付方式",
] as const;

export const SUBSCRIPTION_CSV_HEADERS = [
  "名称",
  "金额(元)",
  "周期",
  "开始日期",
  "下次扣费日/到期日",
  "状态",
  "分类",
  "备注",
  "服务商",
  "币种",
  "原币金额",
  "支付方式",
  "自动续费",
  "试用截止日",
] as const;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) by prefixing a single quote
 * before values starting with =, +, -, @, Tab, CR, or LF (even after whitespace).
 */
export function neutralizeCsvFormula(str: string): string {
  if (FORMULA_INJECTION_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Reverses `neutralizeCsvFormula` when importing CSV files previously exported by this app.
 */
export function unneutralizeCsvFormula(str: string): string {
  if (str.startsWith("'") && FORMULA_INJECTION_RE.test(str.slice(1))) {
    return str.slice(1);
  }
  return str;
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const str = neutralizeCsvFormula(raw);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsv(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  // Prepend UTF-8 BOM so Excel / Numbers opens Chinese text without mojibake.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

interface PaymentCsv {
  provider?: string;
  currency?: string;
  originalAmountCents?: number;
  paymentMethod?: string;
}

export interface PurchaseCsvRecord extends PaymentCsv {
  name: string;
  amountCents: number;
  categoryName: string;
  purchaseDate: string;
  channel: string;
  note: string;
}

export interface SubscriptionCsvRecord extends PaymentCsv {
  expired?: boolean;
  inTrial?: boolean;
  upcomingTrial?: boolean;
  autoRenew?: boolean;
  trialEndDate?: string | null;
  name: string;
  amountCents: number;
  billingCycle: BillingCycle;
  intervalMonths?: number;
  startDate: string;
  nextBillingDate: string;
  status: SubscriptionStatus;
  categoryName: string;
  note: string;
}

export function formatPurchasesCsv(records: PurchaseCsvRecord[]): string {
  const headers = [...PURCHASE_CSV_HEADERS];
  const rows = records.map((item) => [
    item.name,
    formatCentsForInput(item.amountCents),
    item.categoryName,
    item.purchaseDate,
    item.channel,
    item.note,
    item.provider,
    item.currency ?? "CNY",
    formatOriginalAmount(item.originalAmountCents ?? item.amountCents, item.currency ?? "CNY"),
    item.paymentMethod,
  ]);
  return buildCsv(headers, rows);
}

export function formatSubscriptionsCsv(records: SubscriptionCsvRecord[]): string {
  const headers = [...SUBSCRIPTION_CSV_HEADERS];
  const rows = records.map((item) => [
    item.name,
    formatCentsForInput(item.amountCents),
    cycleLabel(item.billingCycle, item.intervalMonths),
    item.startDate,
    item.nextBillingDate,
    subscriptionStatusLabel(item),
    item.categoryName,
    item.note,
    item.provider,
    item.currency ?? "CNY",
    formatOriginalAmount(item.originalAmountCents ?? item.amountCents, item.currency ?? "CNY"),
    item.paymentMethod,
    item.autoRenew === false ? "否" : "是",
    item.trialEndDate,
  ]);
  return buildCsv(headers, rows);
}
