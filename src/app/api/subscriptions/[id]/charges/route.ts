import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { syncCharges } from "@/db/charges";
import { charges, subscriptions } from "@/db/schema";
import { getTodayDateString } from "@/lib/finance";
import { guardWriteRequest } from "@/lib/request-guard";
import { validatePayment } from "@/lib/validation";

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, context: Context) {
  const id = Number((await context.params).id);
  const db = getDb();
  if (!Number.isSafeInteger(id) || id <= 0 || !db.select({ id: subscriptions.id }).from(subscriptions)
    .where(eq(subscriptions.id, id)).get()) return Response.json({ error: "订阅不存在" }, { status: 404 });
  syncCharges(db, getTodayDateString(), false, id);
  return Response.json(db.select().from(charges).where(eq(charges.subscriptionId, id))
    .orderBy(desc(charges.dueDate)).all());
}

export async function PATCH(request: Request, context: Context) {
  const rejected = guardWriteRequest(request);
  if (rejected) return rejected;
  const id = Number((await context.params).id);
  const body = await request.json().catch(() => null);
  if (!Number.isSafeInteger(body?.id) || !["paid", "pending", "skipped"].includes(body.status)) {
    return Response.json({ error: "扣款编号或状态无效" }, { status: 400 });
  }
  const db = getDb();
  const where = and(eq(charges.subscriptionId, id), eq(charges.id, body.id));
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
    currency, amountCents, originalAmountCents, status: body.status,
    paidAt: body.status === "paid" ? row.paidAt ?? now : null, updatedAt: now,
  }).where(where).returning().get());
}
