import { asc, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { CATEGORY_COLOR_SWATCHES, DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import { categories, purchases, subscriptions } from "@/db/schema";
import { createSnapshot, toPublicSnapshotInfo, type PublicSnapshotInfo } from "@/lib/backup";
import { getTodayDateString, resolveEffectiveNextBillingDate, scheduleAnchor } from "@/lib/finance";
import { validateCategoryPayload } from "@/lib/validation";
import type { DetectedCsvEncoding } from "./decode";
import type { CsvImportTargetType, CsvSourceType } from "./mapping";
import { evaluateCsvImport, type CsvImportOptions } from "./preview";

export interface CsvImportFailure {
  rowNumber: number;
  name: string;
  reason: string;
}

export interface CsvImportExecuteOptions extends CsvImportOptions {
  confirm: boolean;
  skipErrorRows?: boolean;
  onBeforeInsertRow?: (rowNumber: number) => void;
}

export interface CsvImportExecuteResult {
  ok: boolean;
  rolledBack: boolean;
  sourceType: CsvSourceType;
  targetType: CsvImportTargetType;
  detectedEncoding: DetectedCsvEncoding;
  importedCount: number;
  skippedCount: number;
  duplicateSkippedCount: number;
  refundSkippedCount: number;
  errorSkippedCount: number;
  failedCount: number;
  failures: CsvImportFailure[];
  createdCategories: Array<{ id: number; name: string; color: string }>;
  preImportSnapshot: PublicSnapshotInfo | null;
  error?: string;
}

export async function executeCsvImport(
  options: CsvImportExecuteOptions,
): Promise<CsvImportExecuteResult> {
  if (options.confirm !== true) {
    throw new Error("导入操作需要明确确认参数 confirm: true");
  }

  const preview = evaluateCsvImport(options);
  const skipErrorRows = Boolean(options.skipErrorRows);

  const errorRows = preview.rows.filter((r) => r.status === "error");
  const refundSkippedCount = preview.rows.filter((r) => r.status === "refund").length;
  const duplicateSkippedCount = preview.rows.filter(
    (r) => r.status === "duplicate" && !r.forceImport,
  ).length;
  const rowsToInsert = preview.rows.filter(
    (r) => r.status === "ready" || (r.status === "duplicate" && r.forceImport),
  );
  const errorSkippedCount = skipErrorRows ? errorRows.length : 0;
  const skippedCount = refundSkippedCount + duplicateSkippedCount + errorSkippedCount;

  if (errorRows.length > 0 && !skipErrorRows) {
    return {
      ok: false,
      rolledBack: true,
      sourceType: preview.sourceType,
      targetType: preview.targetType,
      detectedEncoding: preview.detectedEncoding,
      importedCount: 0,
      skippedCount: refundSkippedCount + duplicateSkippedCount,
      duplicateSkippedCount,
      refundSkippedCount,
      errorSkippedCount: 0,
      failedCount: errorRows.length,
      failures: errorRows.map((r) => ({
        rowNumber: r.rowNumber,
        name: r.name || `第 ${r.rowNumber} 行`,
        reason: r.error ?? "行数据校验失败",
      })),
      createdCategories: [],
      preImportSnapshot: null,
      error: `共有 ${errorRows.length} 行数据校验失败，已整体回滚未写入任何记录`,
    };
  }

  if (rowsToInsert.length === 0) {
    return {
      ok: true,
      rolledBack: false,
      sourceType: preview.sourceType,
      targetType: preview.targetType,
      detectedEncoding: preview.detectedEncoding,
      importedCount: 0,
      skippedCount,
      duplicateSkippedCount,
      refundSkippedCount,
      errorSkippedCount,
      failedCount: 0,
      failures: [],
      createdCategories: [],
      preImportSnapshot: null,
    };
  }

  const { snapshot } = await createSnapshot();
  const preImportSnapshot = toPublicSnapshotInfo(snapshot);
  const db = getDb();

  let currentRowNumber = 0;
  let currentRowName = "";

  try {
    const txResult = db.transaction((tx) => {
      const now = new Date().toISOString();
      const today = getTodayDateString();
      const existingCats = tx
        .select()
        .from(categories)
        .orderBy(asc(categories.sortOrder), asc(categories.id))
        .all();
      const catIdByName = new Map(existingCats.map((c) => [c.name, c.id]));

      let fallbackId = catIdByName.get(DEFAULT_FALLBACK_CATEGORY_NAME);
      if (fallbackId === undefined) {
        const insertedFallback = tx
          .insert(categories)
          .values({
            name: DEFAULT_FALLBACK_CATEGORY_NAME,
            color: "#64748b",
            isPreset: true,
            sortOrder: 99,
            createdAt: now,
          })
          .returning({ id: categories.id })
          .get();
        fallbackId = insertedFallback.id;
        catIdByName.set(DEFAULT_FALLBACK_CATEGORY_NAME, fallbackId);
      }

      const [{ maxOrder }] = tx
        .select({ maxOrder: sql<number>`coalesce(max(${categories.sortOrder}), 0)` })
        .from(categories)
        .all();
      let nextOrder = Number(maxOrder) >= 99 ? 50 : Number(maxOrder) + 1;

      const createdCategories: Array<{ id: number; name: string; color: string }> = [];
      const swatches = CATEGORY_COLOR_SWATCHES.filter((c) => c !== "#64748b");
      let swatchIdx = existingCats.length;

      for (const row of rowsToInsert) {
        if (row.categoryResolution !== "create") continue;
        const catName = row.rawCategory.trim();
        if (!catName || catIdByName.has(catName)) continue;

        const validCat = validateCategoryPayload({
          name: catName,
          color: swatches[swatchIdx % swatches.length],
        });
        if (!validCat.ok) {
          currentRowNumber = row.rowNumber;
          currentRowName = row.name;
          throw new Error(validCat.error);
        }
        swatchIdx += 1;

        const insertedCat = tx
          .insert(categories)
          .values({
            name: validCat.data.name,
            color: validCat.data.color,
            isPreset: false,
            sortOrder: nextOrder,
            createdAt: now,
          })
          .returning({ id: categories.id, name: categories.name, color: categories.color })
          .get();
        nextOrder = nextOrder >= 98 ? 50 : nextOrder + 1;
        catIdByName.set(insertedCat.name, insertedCat.id);
        createdCategories.push(insertedCat);
      }

      for (const row of rowsToInsert) {
        currentRowNumber = row.rowNumber;
        currentRowName = row.name || `第 ${row.rowNumber} 行`;
        options.onBeforeInsertRow?.(row.rowNumber);

        const resolvedName = row.rawCategory.trim();
        const categoryId =
          row.categoryResolution === "fallback"
            ? fallbackId
            : (catIdByName.get(resolvedName) ?? fallbackId);

        if (preview.targetType === "purchase") {
          if (!row.purchasePayload) {
            throw new Error("缺少有效的购物记录字段");
          }
          tx.insert(purchases)
            .values({
              ...row.purchasePayload,
              categoryId,
              createdAt: now,
              updatedAt: now,
            })
            .run();
        } else {
          if (!row.subscriptionPayload) {
            throw new Error("缺少有效的订阅字段");
          }
          const sub = row.subscriptionPayload;
          const billingAnchor = scheduleAnchor(sub);
          const normalizedNextBillingDate = resolveEffectiveNextBillingDate(
            { ...sub, billingAnchor },
            today,
          );
          tx.insert(subscriptions)
            .values({
              ...sub,
              categoryId,
              billingAnchor,
              intervalMonths: sub.intervalMonths ?? 1,
              nextBillingDate: normalizedNextBillingDate,
              createdAt: now,
              updatedAt: now,
            })
            .run();
        }
      }

      return { createdCategories, importedCount: rowsToInsert.length };
    });

    return {
      ok: true,
      rolledBack: false,
      sourceType: preview.sourceType,
      targetType: preview.targetType,
      detectedEncoding: preview.detectedEncoding,
      importedCount: txResult.importedCount,
      skippedCount,
      duplicateSkippedCount,
      refundSkippedCount,
      errorSkippedCount,
      failedCount: 0,
      failures: [],
      createdCategories: txResult.createdCategories,
      preImportSnapshot,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "写入数据库失败";
    return {
      ok: false,
      rolledBack: true,
      sourceType: preview.sourceType,
      targetType: preview.targetType,
      detectedEncoding: preview.detectedEncoding,
      importedCount: 0,
      skippedCount,
      duplicateSkippedCount,
      refundSkippedCount,
      errorSkippedCount,
      failedCount: 1,
      failures: [
        {
          rowNumber: currentRowNumber || 1,
          name: currentRowName || "导入事务",
          reason,
        },
      ],
      createdCategories: [],
      preImportSnapshot,
      error: `导入失败并已整体回滚：${reason}`,
    };
  }
}
