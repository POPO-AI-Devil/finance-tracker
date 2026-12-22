import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, purchases } from "@/db/schema";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";
import { mergeExpensePatch, validatePurchasePayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const { id } = await context.params;
  const purchaseId = Number(id);
  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return NextResponse.json({ error: "购物记录 ID 无效" }, { status: 400 });
  }

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }
  if (bodyRes.empty) {
    return NextResponse.json({ error: "请求体不能为空" }, { status: 400 });
  }
  const body = bodyRes.data;

  try {
    const db = getDb();
    const existing = db.select().from(purchases).where(eq(purchases.id, purchaseId)).get();
    if (!existing) {
      return NextResponse.json({ error: "购物记录不存在" }, { status: 404 });
    }

    const parsed = validatePurchasePayload(mergeExpensePatch(existing, body));
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const category = db
      .select()
      .from(categories)
      .where(eq(categories.id, parsed.data.categoryId))
      .get();
    if (!category) {
      return NextResponse.json({ error: "所选分类不存在" }, { status: 400 });
    }

    const updated = db
      .update(purchases)
      .set({
        ...parsed.data,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(purchases.id, purchaseId))
      .returning()
      .get();

    return NextResponse.json({
      purchase: {
        ...updated,
        categoryName: category.name,
        categoryColor: category.color,
      },
    });
  } catch (err) {
    return serverErrorResponse("purchases:patch", err, "更新购物记录失败，请查看服务端日志");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardWriteRequest(request, { requireJsonContentType: false });
  if (blocked) return blocked;
  const { id } = await context.params;
  const purchaseId = Number(id);
  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return NextResponse.json({ error: "购物记录 ID 无效" }, { status: 400 });
  }

  try {
    const db = getDb();
    const deleted = db.delete(purchases).where(eq(purchases.id, purchaseId)).run();
    if (deleted.changes === 0) {
      return NextResponse.json({ error: "购物记录不存在" }, { status: 404 });
    }

    return NextResponse.json({ deletedId: purchaseId });
  } catch (err) {
    return serverErrorResponse("purchases:delete", err, "删除购物记录失败，请查看服务端日志");
  }
}
