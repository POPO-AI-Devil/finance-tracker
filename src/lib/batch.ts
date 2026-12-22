import { NextResponse } from "next/server";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, charges, purchases, subscriptions } from "@/db/schema";
import { readJsonBodyWithLimit } from "./backup";
import { guardWriteRequest } from "./request-guard";
import { validateBatchPayload, type BatchPayload } from "./validation";

const MAX_BATCH_BODY_BYTES = 64 * 1024; // 64 KB

export class BatchError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface BatchUpdateCategoryPreview {
  action: "updateCategory";
  affectedCount: number;
  changedCount: number;
  unchangedCount: number;
  totalAmountCents: number;
  targetCategoryId: number;
  targetCategoryName: string;
}

export interface BatchDeletePreview {
  action: "delete";
  affectedCount: number;
  totalAmountCents: number;
  chargeCount: number;
}

export type BatchPreviewResult = BatchUpdateCategoryPreview | BatchDeletePreview;

export interface BatchUpdateCategoryResult {
  action: "updateCategory";
  updatedCount: number;
  categoryId: number;
  categoryName: string;
}

export interface BatchDeleteResult {
  action: "delete";
  deletedCount: number;
  deletedChargeCount: number;
}

export type BatchExecuteResult = BatchUpdateCategoryResult | BatchDeleteResult;

type TargetKind = "purchases" | "subscriptions";

function getTargetTable(kind: TargetKind) {
  return kind === "purchases" ? purchases : subscriptions;
}

export function previewBatchAction(
  kind: TargetKind,
  payload: BatchPayload,
): BatchPreviewResult {
  const db = getDb();
  const table = getTargetTable(kind);

  const rows = db
    .select({
      id: table.id,
      categoryId: table.categoryId,
      amountCents: table.amountCents,
    })
    .from(table)
    .where(inArray(table.id, payload.ids))
    .all();

  if (rows.length !== payload.ids.length) {
    throw new BatchError(
      404,
      `部分选中记录已不存在（请求 ${payload.ids.length} 条，实际存在 ${rows.length} 条），请刷新列表后重试`,
    );
  }

  const totalAmountCents = rows.reduce((sum, r) => sum + r.amountCents, 0);

  if (payload.action === "updateCategory") {
    const category = db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.id, payload.categoryId))
      .get();
    if (!category) {
      throw new BatchError(400, "所选目标分类不存在");
    }

    const changedCount = rows.filter((r) => r.categoryId !== payload.categoryId).length;
    return {
      action: "updateCategory",
      affectedCount: rows.length,
      changedCount,
      unchangedCount: rows.length - changedCount,
      totalAmountCents,
      targetCategoryId: category.id,
      targetCategoryName: category.name,
    };
  }

  let chargeCount = 0;
  if (kind === "subscriptions") {
    const row = db
      .select({ count: sql<number>`count(*)` })
      .from(charges)
      .where(inArray(charges.subscriptionId, payload.ids))
      .get();
    chargeCount = Number(row?.count ?? 0);
  }

  return {
    action: "delete",
    affectedCount: rows.length,
    totalAmountCents,
    chargeCount,
  };
}

export function executeBatchAction(
  kind: TargetKind,
  payload: BatchPayload,
): BatchExecuteResult {
  if (payload.action === "delete" && !payload.confirm) {
    throw new BatchError(400, "批量删除需要明确确认（confirm: true）");
  }

  const db = getDb();
  const table = getTargetTable(kind);
  const now = new Date().toISOString();

  return db.transaction((tx) => {
    if (payload.action === "updateCategory") {
      const category = tx
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.id, payload.categoryId))
        .get();
      if (!category) {
        throw new BatchError(400, "所选目标分类不存在");
      }

      const updated = tx
        .update(table)
        .set({ categoryId: payload.categoryId, updatedAt: now })
        .where(inArray(table.id, payload.ids))
        .run();

      if (updated.changes !== payload.ids.length) {
        throw new BatchError(
          404,
          `部分选中记录已不存在（请求 ${payload.ids.length} 条，实际更新 ${updated.changes} 条），事务已回滚`,
        );
      }

      return {
        action: "updateCategory",
        updatedCount: updated.changes,
        categoryId: category.id,
        categoryName: category.name,
      };
    }

    let deletedChargeCount = 0;
    if (kind === "subscriptions") {
      const chargeRes = tx
        .delete(charges)
        .where(inArray(charges.subscriptionId, payload.ids))
        .run();
      deletedChargeCount = chargeRes.changes;
    }

    const deleted = tx
      .delete(table)
      .where(inArray(table.id, payload.ids))
      .run();

    if (deleted.changes !== payload.ids.length) {
      throw new BatchError(
        404,
        `部分选中记录已不存在（请求 ${payload.ids.length} 条，实际删除 ${deleted.changes} 条），事务已回滚`,
      );
    }

    return {
      action: "delete",
      deletedCount: deleted.changes,
      deletedChargeCount,
    };
  });
}

export async function handleBatchPostRequest(
  request: Request,
  kind: TargetKind,
  mode: "preview" | "execute",
): Promise<NextResponse> {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, MAX_BATCH_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }
  if (bodyRes.empty) {
    return NextResponse.json({ error: "请求体不能为空" }, { status: 400 });
  }

  const parsed = validateBatchPayload(bodyRes.data);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    if (mode === "preview") {
      return NextResponse.json(previewBatchAction(kind, parsed.data));
    }
    return NextResponse.json(executeBatchAction(kind, parsed.data));
  } catch (err) {
    if (err instanceof BatchError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : "批量操作失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
