import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { syncCharges } from "@/db/charges";
import { charges, subscriptions } from "@/db/schema";
import { MAX_SMALL_BODY_BYTES, readJsonBodyWithLimit } from "@/lib/backup";
import { getTodayDateString } from "@/lib/finance";
import { guardWriteRequest, serverErrorResponse } from "@/lib/request-guard";
import { validatePayment } from "@/lib/validation";

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, context: Context) {
  try {
    const id = Number((await context.params).id);
    const db = getDb();
    if (!Number.isSafeInteger(id) || id <= 0 || !db.select({ id: subscriptions.id }).from(subscriptions)
      .where(eq(subscriptions.id, id)).get()) return Response.json({ error: "订阅不存在" }, { status: 404 });
    syncCharges(db, getTodayDateString(), false, id);
    return Response.json(db.select().from(charges).where(eq(charges.subscriptionId, id))
      .orderBy(desc(charges.dueDate)).all());
  } catch (err) {
    return serverErrorResponse("charges:get", err, "加载扣款历史失败，请查看服务端日志");
  }
}

export async function PATCH(request: Request, context: Context) {
  const rejected = guardWriteRequest(request);
  if (rejected) return rejected;

  const id = Number((await context.params).id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return Response.json({ error: "订阅 ID 无效" }, { status: 400 });
  }

  const bodyRes = await readJsonBodyWithLimit(request, MAX_SMALL_BODY_BYTES);
  if (!bodyRes.ok) {
    return Response.json({ error: bodyRes.error }, { status: bodyRes.status });
  }
  if (
    bodyRes.empty ||
    !bodyRes.data ||
    typeof bodyRes.data !== "object" ||
    Array.isArray(bodyRes.data)
  ) {
    return Response.json({ error: "扣款编号或状态无效" }, { status: 400 });
  }

  const body = bodyRes.data as Record<string, unknown>;
  const chargeId = body.id;
  const status = body.status;
  if (
    typeof chargeId !== "number" ||
    !Number.isSafeInteger(chargeId) ||
    chargeId <= 0 ||
    (status !== "paid" && status !== "pending" && status !== "skipped")
  ) {
    return Response.json({ error: "扣款编号或状态无效" }, { status: 400 });
  }

  try {
    const db = getDb();
    const where = and(eq(charges.subscriptionId, id), eq(charges.id, chargeId));
    const row = db.select().from(charges).where(where).get();
    if (!row) return Response.json({ error: "扣款记录不存在" }, { status: 404 });
    const payment = validatePayment({
      currency: body.currency ?? row.currency,
      amountCents: body.amountYuan !== undefined ? undefined : body.amountCents ?? row.amountCents,
      amountYuan: body.amountYuan,
      originalAmountCents: body.originalAmount !== undefined ? undefined : body.originalAmountCents ?? row.originalAmountCents,
      originalAmount: body.originalAmount,
    });
    if (!payment.ok) return Response.json({ error: payment.error }, { status: 400 });
    const { currency, amountCents, originalAmountCents } = payment.data;
    const now = new Date().toISOString();
    return Response.json(db.update(charges).set({
      currency, amountCents, originalAmountCents, status,
      paidAt: status === "paid" ? row.paidAt ?? now : null, updatedAt: now,
    }).where(where).returning().get());
  } catch (err) {
    return serverErrorResponse("charges:patch", err, "更新扣款记录失败，请查看服务端日志");
  }
}
