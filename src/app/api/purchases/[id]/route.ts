import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, purchases } from "@/db/schema";
import { mergeExpensePatch, validatePurchasePayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const purchaseId = Number(id);
  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return NextResponse.json({ error: "购物记录 ID 无效" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体不是有效的 JSON" }, { status: 400 });
  }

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
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const purchaseId = Number(id);
  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return NextResponse.json({ error: "购物记录 ID 无效" }, { status: 400 });
  }

  const db = getDb();
  const deleted = db.delete(purchases).where(eq(purchases.id, purchaseId)).run();
  if (deleted.changes === 0) {
    return NextResponse.json({ error: "购物记录不存在" }, { status: 404 });
  }

  return NextResponse.json({ deletedId: purchaseId });
}
