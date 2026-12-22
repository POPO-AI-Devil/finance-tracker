import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, purchases } from "@/db/schema";
import { listPurchases } from "@/lib/queries";
import { validatePurchasePayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month") ?? undefined;
  const rawCategoryId = searchParams.get("categoryId");
  const categoryId = rawCategoryId ? Number(rawCategoryId) : undefined;
  const search = searchParams.get("search") ?? undefined;

  const items = listPurchases({ month, categoryId, search });
  const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0);

  return NextResponse.json({
    purchases: items,
    totalCents,
    count: items.length,
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体不是有效的 JSON" }, { status: 400 });
  }

  const parsed = validatePurchasePayload(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const db = getDb();
  const category = db
    .select()
    .from(categories)
    .where(eq(categories.id, parsed.data.categoryId))
    .get();
  if (!category) {
    return NextResponse.json({ error: "所选分类不存在" }, { status: 400 });
  }

  const now = new Date().toISOString();
  const inserted = db
    .insert(purchases)
    .values({
      ...parsed.data,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  return NextResponse.json(
    {
      purchase: {
        ...inserted,
        categoryName: category.name,
        categoryColor: category.color,
      },
    },
    { status: 201 },
  );
}
