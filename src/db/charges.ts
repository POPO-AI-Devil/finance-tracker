import { eq, isNull, lt, or } from "drizzle-orm";
import { missingChargeDates } from "../lib/finance";
import type { FinanceDatabase } from "./index";
import { charges, subscriptions } from "./schema";

// Empty cursor marks pre-migration rows. NULL marks new subscriptions.
export function syncCharges(db: FinanceDatabase, today: string, migrationOnly = false) {
  const cursor = subscriptions.generatedThrough;
  const filter = migrationOnly ? eq(cursor, "") : or(isNull(cursor), lt(cursor, today));
  if (!db.select({ id: subscriptions.id }).from(subscriptions).where(filter).get()) return;
  db.transaction(tx => {
    const now = new Date().toISOString();
    for (const sub of tx.select().from(subscriptions).where(filter).all()) {
      const legacy = sub.generatedThrough === "";
      for (const dueDate of missingChargeDates(sub, today)) {
        tx.insert(charges).values({
          subscriptionId: sub.id, dueDate, currency: sub.currency,
          originalAmountCents: sub.originalAmountCents || sub.amountCents, amountCents: sub.amountCents,
          status: legacy ? "paid" : "pending", paidAt: legacy ? dueDate + "T00:00:00.000Z" : null,
          note: legacy ? "迁移回填" : "", createdAt: now, updatedAt: now,
        }).onConflictDoNothing().run();
      }
      tx.update(subscriptions).set({ generatedThrough: today }).where(eq(subscriptions.id, sub.id)).run();
    }
  }, { behavior: "immediate" });
}
