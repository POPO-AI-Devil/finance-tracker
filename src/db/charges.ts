import { and, eq, isNull, lt, or } from "drizzle-orm";
import { missingChargeDates } from "../lib/finance";
import type { FinanceDatabase } from "./index";
import { charges, subscriptions } from "./schema";

type Writer = Pick<FinanceDatabase, "select" | "insert" | "update">;
type NewCharge = typeof charges.$inferInsert;

export function insertChargeBatches(db: Writer, rows: NewCharge[], ignoreExisting = false) {
  for (let i = 0; i < rows.length; i += 500) {
    const query = db.insert(charges).values(rows.slice(i, i + 500));
    if (ignoreExisting) query.onConflictDoNothing().run();
    else query.run();
  }
}

// Empty cursor identifies old SQLite rows and v1 imports. NULL means a newly created subscription.
export function fillCharges(db: Writer, today: string, legacyOnly = false, subscriptionId?: number) {
  const cursor = subscriptions.generatedThrough;
  const filter = and(legacyOnly ? eq(cursor, "") : or(isNull(cursor), lt(cursor, today)),
    subscriptionId === undefined ? undefined : eq(subscriptions.id, subscriptionId));
  const now = new Date().toISOString();
  const rows: NewCharge[] = [];
  for (const sub of db.select().from(subscriptions).where(filter).all()) {
    const legacy = sub.generatedThrough === "";
    for (const dueDate of missingChargeDates(sub, today)) {
      rows.push({
        subscriptionId: sub.id, dueDate, currency: sub.currency,
        originalAmountCents: sub.originalAmountCents || sub.amountCents, amountCents: sub.amountCents,
        status: legacy ? "paid" : "pending", paidAt: legacy ? dueDate + "T00:00:00.000Z" : null,
        note: legacy ? "迁移回填" : "", createdAt: now, updatedAt: now,
      });
      if (rows.length === 500) insertChargeBatches(db, rows.splice(0), true);
    }
  }
  insertChargeBatches(db, rows, true);
  db.update(subscriptions).set({ generatedThrough: today }).where(filter).run();
}

export function syncCharges(db: FinanceDatabase, today: string, legacyOnly = false, subscriptionId?: number) {
  const cursor = subscriptions.generatedThrough;
  const filter = and(legacyOnly ? eq(cursor, "") : or(isNull(cursor), lt(cursor, today)),
    subscriptionId === undefined ? undefined : eq(subscriptions.id, subscriptionId));
  if (!db.select({ id: subscriptions.id }).from(subscriptions).where(filter).get()) return;
  db.transaction(tx => fillCharges(tx, today, legacyOnly, subscriptionId), { behavior: "immediate" });
}
