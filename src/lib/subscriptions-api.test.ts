import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET as dashboard } from "@/app/api/dashboard/route";
import { GET as list } from "@/app/api/subscriptions/route";
import { PATCH } from "@/app/api/subscriptions/[id]/route";
import { getDb } from "@/db";
import { categories, subscriptions } from "@/db/schema";

const dir = mkdtempSync(join(tmpdir(), "finance-renewal-"));
const url = "http://localhost/api/subscriptions";

beforeAll(() => {
  vi.stubEnv("FINANCE_DB_PATH", join(dir, "test.db"));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 22, 12));
});

afterAll(() => {
  globalThis.__financeSqlite?.close();
  delete globalThis.__financeDb;
  delete globalThis.__financeSqlite;
  delete globalThis.__financeDbPath;
  delete globalThis.__financeDbInitialized;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function decemberTotal() {
  const response = await dashboard(new Request("http://localhost/api/dashboard?month=2026-12"));
  return (await response.json()).summary.subscriptionTotalCents;
}

it("freezes the date shown by GET when PATCH disables renewal without a date", async () => {
  const db = getDb();
  const [category] = db.select().from(categories).all();
  const now = new Date().toISOString();
  const [row] = db.insert(subscriptions).values([14500, 13800].map(amountCents => ({
    name: "Monthly", amountCents, originalAmountCents: amountCents,
    categoryId: category.id, billingCycle: "monthly" as const,
    startDate: "2026-04-10", nextBillingDate: "2026-05-10",
    createdAt: now, updatedAt: now,
  }))).returning().all();

  async function patch(body: object) {
    const response = await PATCH(
      new Request(url + "/" + row.id, { method: "PATCH", body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: String(row.id) }) },
    );
    expect(response.status).toBe(200);
    return (await response.json()).subscription;
  }

  const response = await list(new Request(url));
  const items = (await response.json()).subscriptions;
  expect(items).toContainEqual(expect.objectContaining({ id: row.id, nextBillingDate: "2027-01-10" }));
  expect(await decemberTotal()).toBe(28300);
  expect(await patch({ autoRenew: false })).toMatchObject({
    autoRenew: false, nextBillingDate: "2027-01-10", expired: false,
  });
  expect(await decemberTotal()).toBe(28300);

  await patch({ status: "cancelled" });
  expect(await patch({ status: "active" })).toMatchObject({ nextBillingDate: "2027-01-10" });
  await patch({ autoRenew: true });
  expect(await patch({ autoRenew: false, nextBillingDate: "2026-12-25" }))
    .toMatchObject({ nextBillingDate: "2026-12-25" });
});
