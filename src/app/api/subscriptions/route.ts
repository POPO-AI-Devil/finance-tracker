import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, subscriptions } from "@/db/schema";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { scheduleAnchor, getTodayDateString, resolveEffectiveNextBillingDate } from "@/lib/finance";
import { enrichSubscriptionRow, listSubscriptions } from "@/lib/queries";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";
import { parseSubscriptionFilterParams, validateSubscriptionPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = parseSubscriptionFilterParams(searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const result = listSubscriptions(undefined, parsed.data);
    return NextResponse.json({
      subscriptions: result.items,
      activeMonthlyTotalCents: result.activeMonthlyTotalCents,
      activeCount: result.activeCount,
      dueSoonCount: result.dueSoonCount,
      expiredCount: result.expiredCount,
      cancelledCount: result.cancelledCount,
      counts: result.counts,
    });
  } catch (err) {
    return serverErrorResponse("subscriptions:get", err, "加载订阅列表失败，请查看服务端日志");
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
  const body = bodyRes.data;

  const parsed = validateSubscriptionPayload(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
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
  } catch (err) {
    return serverErrorResponse("subscriptions:post", err, "创建订阅记录失败，请查看服务端日志");
  }
}
