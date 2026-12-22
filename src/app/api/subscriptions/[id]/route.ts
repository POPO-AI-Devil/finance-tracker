import { syncCharges } from "@/db/charges";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, subscriptions } from "@/db/schema";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { scheduleAnchor, getTodayDateString, resolveEffectiveNextBillingDate } from "@/lib/finance";
import { enrichSubscriptionRow } from "@/lib/queries";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";
import { mergeExpensePatch, validateSubscriptionPayload } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardWriteRequest(request);
  if (blocked) return blocked;

  const { id } = await context.params;
  const subId = Number(id);
  if (!Number.isSafeInteger(subId) || subId <= 0) {
    return NextResponse.json({ error: "订阅 ID 无效" }, { status: 400 });
  }

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return NextResponse.json({ error: bodyRes.error }, { status: bodyRes.status });
  }
  if (bodyRes.empty) {
    return NextResponse.json({ error: "请求体不能为空" }, { status: 400 });
  }
  let body: unknown = bodyRes.data;

  try {
    const db = getDb();
    const existing = db.select().from(subscriptions).where(eq(subscriptions.id, subId)).get();
    if (!existing) {
      return NextResponse.json({ error: "订阅记录不存在" }, { status: 404 });
    }

    const today = getTodayDateString();
    syncCharges(db, today, false, subId);

    // Support lightweight status-only toggle ({ status: "active" | "cancelled" })
    if (
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      Object.keys(body).length === 1 &&
      "status" in body
    ) {
      const status = (body as { status: unknown }).status;
      if (status !== "active" && status !== "cancelled") {
        return NextResponse.json({ error: "订阅状态必须为在用或已取消" }, { status: 400 });
      }

      const nextDate =
        status === "active"
          ? resolveEffectiveNextBillingDate({ ...existing, status }, today)
          : existing.nextBillingDate;

      const updated = db
        .update(subscriptions)
        .set({
          status,
          billingAnchor: scheduleAnchor(existing),
          nextBillingDate: nextDate,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(subscriptions.id, subId))
        .returning()
        .get();

      const category = db
        .select()
        .from(categories)
        .where(eq(categories.id, updated.categoryId))
        .get();

      return NextResponse.json({
        subscription: enrichSubscriptionRow(
          {
            ...updated,
            categoryName: category?.name ?? "其他",
            categoryColor: category?.color ?? "#64748b",
          },
          today,
        ),
      });
    }

    // Resolve the displayed date while the original schedule can still advance.
    if (
      existing.autoRenew && body && typeof body === "object" && !Array.isArray(body) &&
      "autoRenew" in body && body.autoRenew === false &&
      (!("nextBillingDate" in body) || body.nextBillingDate == null ||
        (typeof body.nextBillingDate === "string" && !body.nextBillingDate.trim()))
    ) {
      body = { ...body, nextBillingDate: resolveEffectiveNextBillingDate(existing, today) };
    }

    if (body && typeof body === "object" && !("nextBillingDate" in body) && existing.autoRenew &&
        (("billingCycle" in body && body.billingCycle !== existing.billingCycle) ||
         ("intervalMonths" in body && body.intervalMonths !== existing.intervalMonths) ||
         ("startDate" in body && body.startDate !== existing.startDate))) {
      body = { ...body, nextBillingDate: "" };
    }

    const parsed = validateSubscriptionPayload(mergeExpensePatch(existing, body));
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

    const next = parsed.data;
    const changedCycle = next.startDate !== existing.startDate || next.billingCycle !== existing.billingCycle ||
      (next.intervalMonths ?? 1) !== existing.intervalMonths;
    // The form echoes the displayed (possibly clamped) date even on a price-only edit.
    const manual = body && typeof body === "object" && "nextBillingDate" in body &&
      body.nextBillingDate && next.autoRenew && next.nextBillingDate !== existing.nextBillingDate &&
      next.nextBillingDate !== resolveEffectiveNextBillingDate(existing, today);
    let billingAnchor = manual || changedCycle ? scheduleAnchor(next) : scheduleAnchor(existing);
    if (body && typeof body === "object" && "manualNextDate" in body && next.autoRenew) {
      if (body.manualNextDate === true) billingAnchor = next.nextBillingDate;
      if (body.manualNextDate === false) billingAnchor = next.startDate;
    }
    const normalizedNextBillingDate = resolveEffectiveNextBillingDate({ ...next, billingAnchor }, today);

    const updated = db
      .update(subscriptions)
      .set({
        ...parsed.data,
        billingAnchor,
        intervalMonths: parsed.data.intervalMonths ?? 1,
        nextBillingDate: normalizedNextBillingDate,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(subscriptions.id, subId))
      .returning()
      .get();

    return NextResponse.json({
      subscription: enrichSubscriptionRow(
        {
          ...updated,
          categoryName: category.name,
          categoryColor: category.color,
        },
        today,
      ),
    });
  } catch (err) {
    return serverErrorResponse("subscriptions:patch", err, "更新订阅记录失败，请查看服务端日志");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardWriteRequest(request, { requireJsonContentType: false });
  if (blocked) return blocked;

  const { id } = await context.params;
  const subId = Number(id);
  if (!Number.isSafeInteger(subId) || subId <= 0) {
    return NextResponse.json({ error: "订阅 ID 无效" }, { status: 400 });
  }

  try {
    const db = getDb();
    const deleted = db.delete(subscriptions).where(eq(subscriptions.id, subId)).run();
    if (deleted.changes === 0) {
      return NextResponse.json({ error: "订阅记录不存在" }, { status: 404 });
    }

    return NextResponse.json({ deletedId: subId });
  } catch (err) {
    return serverErrorResponse("subscriptions:delete", err, "删除订阅记录失败，请查看服务端日志");
  }
}
