import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import { categories, purchases, subscriptions } from "@/db/schema";
import { validateCategoryPayload } from "@/lib/validation";
import { decodeCsvInput, type CsvEncodingOption, type DetectedCsvEncoding } from "./decode";
import {
  buildPurchaseExportMapping,
  detectCsvSource,
  guessGenericColumnMapping,
  sanitizeColumnMapping,
  type ColumnMapping,
  type CsvImportTargetType,
  type CsvSourceType,
} from "./mapping";
import { parseCsvText } from "./parse";
import {
  evaluatePurchaseRow,
  evaluateSubscriptionRow,
  type CategoryAction,
  type CategoryResolverContext,
  type DuplicateMatchInfo,
  type EvaluatedCsvRow,
} from "./rows";

export const CSV_PREVIEW_ROW_LIMIT = 200;
export const CSV_PREVIEW_DISPLAY_MAX_CHARS = 200;

export function truncatePreviewDisplay(
  value: string,
  maxChars: number = CSV_PREVIEW_DISPLAY_MAX_CHARS,
): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars - 1)}…`;
}

function normalizeCategoryActions(
  raw?: ReadonlyMap<string, CategoryAction> | Record<string, CategoryAction>,
): Map<string, CategoryAction> {
  if (!raw) return new Map();
  if (raw instanceof Map) {
    return new Map(raw);
  }
  const map = new Map<string, CategoryAction>();
  for (const [name, action] of Object.entries(raw)) {
    if (action === "create" || action === "fallback") {
      map.set(name, action);
    }
  }
  return map;
}

export interface CsvImportOptions {
  csvBase64?: string;
  csvText?: string;
  encoding?: CsvEncodingOption;
  columnMapping?: ColumnMapping;
  categoryActions?: ReadonlyMap<string, CategoryAction> | Record<string, CategoryAction>;
  forceImportRows?: number[];
  forceImportAllDuplicates?: boolean;
}

export interface CsvRefundItem {
  rowNumber: number;
  name: string;
  rawAmount: string;
  date: string;
  note: string;
}

export interface CsvErrorRowSummary {
  rowNumber: number;
  reason: string;
}

export interface UnmatchedCategoryInfo {
  name: string;
  count: number;
  readyCount: number;
  duplicateCount: number;
  action: CategoryAction;
  validForCreate: boolean;
  validationError?: string;
}

export interface CsvPreviewSummary {
  totalRows: number;
  readyCount: number;
  duplicateCount: number;
  refundCount: number;
  errorCount: number;
}

export interface CsvImportPreviewInternal {
  sourceType: CsvSourceType;
  targetType: CsvImportTargetType;
  detectedEncoding: DetectedCsvEncoding;
  headers: string[];
  columnMapping: ColumnMapping;
  rows: EvaluatedCsvRow[];
  refundRows: CsvRefundItem[];
  errorRows: CsvErrorRowSummary[];
  unmatchedCategories: UnmatchedCategoryInfo[];
  existingCategories: Array<{ id: number; name: string; color: string }>;
  summary: CsvPreviewSummary;
  sampleRows: string[][];
}

export type CsvPreviewRow = Omit<EvaluatedCsvRow, "purchasePayload" | "subscriptionPayload">;

export type CsvImportPreviewResult = Omit<CsvImportPreviewInternal, "rows"> & {
  rows: CsvPreviewRow[];
  rowsTruncated: boolean;
  previewRowLimit: number;
};

export function evaluateCsvImport(options: CsvImportOptions): CsvImportPreviewInternal {
  const { text, detectedEncoding } = decodeCsvInput({
    csvBase64: options.csvBase64,
    csvText: options.csvText,
    encoding: options.encoding ?? "auto",
  });

  const { headers, rows } = parseCsvText(text);
  const sourceType = detectCsvSource(headers);
  const targetType: CsvImportTargetType =
    sourceType === "finance-subscriptions" ? "subscription" : "purchase";

  const columnMapping: ColumnMapping =
    sourceType === "finance-purchases"
      ? buildPurchaseExportMapping(headers)
      : sourceType === "finance-subscriptions"
        ? {}
        : options.columnMapping !== undefined
          ? sanitizeColumnMapping(headers, options.columnMapping)
          : guessGenericColumnMapping(headers);

  const db = getDb();
  const categoryRows = db
    .select({ id: categories.id, name: categories.name, color: categories.color })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.id))
    .all();

  const categoryByName = new Map(categoryRows.map((c) => [c.name, c]));
  const fallbackCat = categoryByName.get(DEFAULT_FALLBACK_CATEGORY_NAME) ?? categoryRows[0];
  const fallbackCategoryId = fallbackCat?.id ?? 1;
  const fallbackCategoryName = fallbackCat?.name ?? DEFAULT_FALLBACK_CATEGORY_NAME;

  const duplicateMap = new Map<string, DuplicateMatchInfo>();
  if (targetType === "purchase") {
    for (const row of db
      .select({
        id: purchases.id,
        name: purchases.name,
        amountCents: purchases.amountCents,
        purchaseDate: purchases.purchaseDate,
      })
      .from(purchases)
      .all()) {
      duplicateMap.set(`${row.purchaseDate}\0${row.amountCents}\0${row.name}`, {
        id: row.id,
        name: row.name,
        date: row.purchaseDate,
        amountCents: row.amountCents,
      });
    }
  } else {
    for (const row of db
      .select({
        id: subscriptions.id,
        name: subscriptions.name,
        amountCents: subscriptions.amountCents,
        startDate: subscriptions.startDate,
      })
      .from(subscriptions)
      .all()) {
      duplicateMap.set(`${row.startDate}\0${row.amountCents}\0${row.name}`, {
        id: row.id,
        name: row.name,
        date: row.startDate,
        amountCents: row.amountCents,
      });
    }
  }

  const categoryActions = normalizeCategoryActions(options.categoryActions);
  const categoryCtx: CategoryResolverContext = {
    categoryByName,
    fallbackCategoryId,
    fallbackCategoryName,
    categoryActions,
    unmatchedCounts: new Map(),
  };

  const forceImportSet = new Set(options.forceImportRows ?? []);
  const forceImportAllDuplicates = Boolean(options.forceImportAllDuplicates);
  const headerIndex = new Map(headers.map((h, idx) => [h, idx]));
  const unneutralize = sourceType === "finance-purchases";

  const evaluatedRows = rows.map((row) =>
    targetType === "subscription"
      ? evaluateSubscriptionRow({
          rowNumber: row.rowNumber,
          cells: row.cells,
          headerIndex,
          categoryCtx,
          duplicates: duplicateMap,
          forceImportSet,
          forceImportAllDuplicates,
        })
      : evaluatePurchaseRow({
          rowNumber: row.rowNumber,
          cells: row.cells,
          mapping: columnMapping,
          unneutralize,
          categoryCtx,
          duplicates: duplicateMap,
          forceImportSet,
          forceImportAllDuplicates,
        }),
  );

  const refundRows: CsvRefundItem[] = [];
  const errorRows: CsvErrorRowSummary[] = [];
  const unmatchedReadyCounts = new Map<string, number>();
  const unmatchedDuplicateCounts = new Map<string, number>();
  let readyCount = 0;
  let duplicateCount = 0;
  let refundCount = 0;
  let errorCount = 0;

  for (const row of evaluatedRows) {
    if (row.status === "refund") {
      refundCount += 1;
      if (refundRows.length < CSV_PREVIEW_ROW_LIMIT) {
        refundRows.push({
          rowNumber: row.rowNumber,
          name: row.name,
          rawAmount: row.rawAmount,
          date: row.date,
          note: row.note,
        });
      }
    } else if (row.status === "ready") {
      readyCount += 1;
      if (row.rawCategory) {
        unmatchedReadyCounts.set(
          row.rawCategory,
          (unmatchedReadyCounts.get(row.rawCategory) ?? 0) + 1,
        );
      }
    } else if (row.status === "duplicate") {
      duplicateCount += 1;
      if (row.rawCategory) {
        unmatchedDuplicateCounts.set(
          row.rawCategory,
          (unmatchedDuplicateCounts.get(row.rawCategory) ?? 0) + 1,
        );
      }
    } else {
      errorCount += 1;
      errorRows.push({
        rowNumber: row.rowNumber,
        reason: row.error ?? "行数据校验失败",
      });
    }
  }

  const unmatchedCategories: UnmatchedCategoryInfo[] = Array.from(
    categoryCtx.unmatchedCounts.entries(),
  ).map(([name, count]) => {
    const valid = validateCategoryPayload({ name });
    return {
      name,
      count,
      readyCount: unmatchedReadyCounts.get(name) ?? 0,
      duplicateCount: unmatchedDuplicateCounts.get(name) ?? 0,
      action: categoryActions.get(name) ?? "fallback",
      validForCreate: valid.ok,
      validationError: valid.ok ? undefined : valid.error,
    };
  });

  return {
    sourceType,
    targetType,
    detectedEncoding,
    headers,
    columnMapping,
    rows: evaluatedRows,
    refundRows,
    errorRows,
    unmatchedCategories,
    existingCategories: categoryRows,
    summary: {
      totalRows: evaluatedRows.length,
      readyCount,
      duplicateCount,
      refundCount,
      errorCount,
    },
    sampleRows: rows.slice(0, 5).map((r) => r.cells),
  };
}

export function previewCsvImport(options: CsvImportOptions): CsvImportPreviewResult {
  const internal = evaluateCsvImport(options);
  return {
    ...internal,
    headers: internal.headers.map((h) => truncatePreviewDisplay(h)),
    sampleRows: internal.sampleRows.map((row) => row.map((cell) => truncatePreviewDisplay(cell))),
    refundRows: internal.refundRows.map((item) => ({
      ...item,
      name: truncatePreviewDisplay(item.name),
      rawAmount: truncatePreviewDisplay(item.rawAmount),
      date: truncatePreviewDisplay(item.date),
      note: truncatePreviewDisplay(item.note),
    })),
    errorRows: internal.errorRows.map((item) => ({
      rowNumber: item.rowNumber,
      reason: truncatePreviewDisplay(item.reason),
    })),
    unmatchedCategories: internal.unmatchedCategories.map((cat) => ({
      ...cat,
      name: truncatePreviewDisplay(cat.name),
      validationError: cat.validationError
        ? truncatePreviewDisplay(cat.validationError)
        : undefined,
    })),
    rows: internal.rows.slice(0, CSV_PREVIEW_ROW_LIMIT).map((row) => {
      const { purchasePayload: _p, subscriptionPayload: _s, ...publicRow } = row;
      void _p;
      void _s;
      return {
        ...publicRow,
        name: truncatePreviewDisplay(publicRow.name),
        rawAmount: truncatePreviewDisplay(publicRow.rawAmount),
        date: truncatePreviewDisplay(publicRow.date),
        nextBillingDate: publicRow.nextBillingDate
          ? truncatePreviewDisplay(publicRow.nextBillingDate)
          : undefined,
        channel: publicRow.channel !== undefined
          ? truncatePreviewDisplay(publicRow.channel)
          : undefined,
        provider: truncatePreviewDisplay(publicRow.provider),
        paymentMethod: truncatePreviewDisplay(publicRow.paymentMethod),
        note: truncatePreviewDisplay(publicRow.note),
        rawCategory: truncatePreviewDisplay(publicRow.rawCategory),
        resolvedCategoryName: truncatePreviewDisplay(publicRow.resolvedCategoryName),
        error: publicRow.error ? truncatePreviewDisplay(publicRow.error) : undefined,
        duplicateMatch: publicRow.duplicateMatch
          ? {
              ...publicRow.duplicateMatch,
              name: truncatePreviewDisplay(publicRow.duplicateMatch.name),
            }
          : undefined,
      };
    }),
    rowsTruncated: internal.rows.length > CSV_PREVIEW_ROW_LIMIT,
    previewRowLimit: CSV_PREVIEW_ROW_LIMIT,
  };
}
