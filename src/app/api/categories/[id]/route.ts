import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import { categories, purchases, subscriptions } from "@/db/schema";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardWriteRequest(request, { requireJsonContentType: false });
  if (blocked) return blocked;

  const { id } = await context.params;
  const categoryId = Number(id);
  if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
    return NextResponse.json({ error: "分类 ID 无效" }, { status: 400 });
  }

  try {
    const db = getDb();

    const target = db.select().from(categories).where(eq(categories.id, categoryId)).get();
    if (!target) {
      return NextResponse.json({ error: "分类不存在" }, { status: 404 });
    }

    if (target.name === DEFAULT_FALLBACK_CATEGORY_NAME) {
      return NextResponse.json(
        { error: "「其他」为系统保留默认分类，不可删除" },
        { status: 400 },
      );
    }

    const result = db.transaction((tx) => {
      let fallback = tx
        .select()
        .from(categories)
        .where(eq(categories.name, DEFAULT_FALLBACK_CATEGORY_NAME))
        .get();

      if (!fallback) {
        fallback = tx
          .insert(categories)
          .values({
            name: DEFAULT_FALLBACK_CATEGORY_NAME,
            color: "#64748b",
            isPreset: true,
            sortOrder: 99,
            createdAt: new Date().toISOString(),
          })
          .returning()
          .get();
      }

      const updatedPurchases = tx
        .update(purchases)
        .set({ categoryId: fallback.id, updatedAt: new Date().toISOString() })
        .where(eq(purchases.categoryId, categoryId))
        .run();

      const updatedSubscriptions = tx
        .update(subscriptions)
        .set({ categoryId: fallback.id, updatedAt: new Date().toISOString() })
        .where(eq(subscriptions.categoryId, categoryId))
        .run();

      tx.delete(categories).where(eq(categories.id, categoryId)).run();

      return {
        deletedId: categoryId,
        fallbackCategoryName: fallback.name,
        reassignedPurchases: updatedPurchases.changes,
        reassignedSubscriptions: updatedSubscriptions.changes,
      };
    });

    return NextResponse.json(result);
  } catch (err) {
    return serverErrorResponse("categories:delete", err, "删除分类失败，请查看服务端日志");
  }
}
