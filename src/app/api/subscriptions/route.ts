import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, subscriptions } from "@/db/schema";
import {
  calculateMonthlyEquivalentCents,
  getDaysUntilNextBilling,
  isSubscriptionDueSoon,
} from "@/lib/finance";
import { listSubscriptions } from "@/lib/queries";
import { validateSubscriptionPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET() {
  const result = listSubscriptions();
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

  const now = new Date().toISOString();
  const inserted = db
    .insert(subscriptions)
    .values({
      ...parsed.data,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  return NextResponse.json(
    {
      subscription: {
        ...inserted,
        categoryName: category.name,
        categoryColor: category.color,
        monthlyEquivalentCents: calculateMonthlyEquivalentCents(
          inserted.amountCents,
          inserted.billingCycle,
        ),
        daysUntilNextBilling: getDaysUntilNextBilling(inserted.nextBillingDate),
        dueSoon: isSubscriptionDueSoon(inserted),
      },
    },
    { status: 201 },
  );
}
