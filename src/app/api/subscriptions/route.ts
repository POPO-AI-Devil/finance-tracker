import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, subscriptions } from "@/db/schema";
import { scheduleAnchor, getTodayDateString, resolveEffectiveNextBillingDate } from "@/lib/finance";
import { enrichSubscriptionRow, listSubscriptions } from "@/lib/queries";
import { validateSubscriptionPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const result = listSubscriptions(undefined, new URL(request.url).searchParams.get("provider")?.trim());
  return NextResponse.json({
    subscriptions: result.items,
    activeMonthlyTotalCents: result.activeMonthlyTotalCents,
    activeCount: result.activeCount,
    dueSoonCount: result.dueSoonCount,
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体不是有效的 JSON" }, { status: 400 });
  }

  const parsed = validateSubscriptionPayload(body);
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

  const today = getTodayDateString();
  const manual = body && typeof body === "object" && "manualNextDate" in body && body.manualNextDate === true;
  const billingAnchor = manual && parsed.data.autoRenew ? parsed.data.nextBillingDate : scheduleAnchor(parsed.data);
  const normalizedNextBillingDate = resolveEffectiveNextBillingDate({ ...parsed.data, billingAnchor }, today);

  const now = new Date().toISOString();
  const inserted = db
    .insert(subscriptions)
    .values({
      ...parsed.data,
      billingAnchor,
      nextBillingDate: normalizedNextBillingDate,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  return NextResponse.json(
    {
      subscription: enrichSubscriptionRow(
        {
          ...inserted,
          categoryName: category.name,
          categoryColor: category.color,
        },
        today,
      ),
    },
    { status: 201 },
  );
}
