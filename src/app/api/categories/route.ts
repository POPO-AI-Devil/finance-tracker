import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { categories } from "@/db/schema";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { listCategoriesWithUsage } from "@/lib/queries";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";
import { validateCategoryPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const list = listCategoriesWithUsage();
    return NextResponse.json({ categories: list });
  } catch (err) {
    return serverErrorResponse("categories:get", err, "加载分类列表失败，请查看服务端日志");
  }
}

export async function POST(request: Request) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }
  if (bodyRes.empty) {
    return NextResponse.json({ error: "请求体不能为空" }, { status: 400 });
  }

  const parsed = validateCategoryPayload(bodyRes.data);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const db = getDb();
    const existing = db
      .select()
      .from(categories)
      .where(eq(categories.name, parsed.data.name))
      .get();
    if (existing) {
      return NextResponse.json(
        { error: `分类「${parsed.data.name}」已存在` },
        { status: 409 },
      );
    }

    const [{ maxOrder }] = db
      .select({ maxOrder: sql<number>`coalesce(max(${categories.sortOrder}), 0)` })
      .from(categories)
      .all();

    const nextOrder = Number(maxOrder) >= 99 ? 50 : Number(maxOrder) + 1;
    const now = new Date().toISOString();

    const inserted = db
      .insert(categories)
      .values({
        name: parsed.data.name,
        color: parsed.data.color,
        isPreset: false,
        sortOrder: nextOrder,
        createdAt: now,
      })
      .returning()
      .get();

    return NextResponse.json({ category: inserted }, { status: 201 });
  } catch (err) {
    return serverErrorResponse("categories:post", err, "创建分类失败，请查看服务端日志");
  }
}
