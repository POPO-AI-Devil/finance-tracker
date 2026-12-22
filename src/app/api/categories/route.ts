import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { categories } from "@/db/schema";
import { listCategoriesWithUsage } from "@/lib/queries";
import { validateCategoryPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  const list = listCategoriesWithUsage();
  return NextResponse.json({ categories: list });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体不是有效的 JSON" }, { status: 400 });
  }

  const parsed = validateCategoryPayload(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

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
}
