import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PATCH as changeSubscription } from "@/app/api/subscriptions/[id]/route";
import { PATCH as changeCharge } from "@/app/api/subscriptions/[id]/charges/route";
import { getDb, runMigrations } from "@/db";
import { categories, charges, subscriptions } from "@/db/schema";
import { listSubscriptions, getDashboardData } from "./queries";
import { exportJsonBackup, previewJsonRestore, restoreFromJsonBackup, validateJsonBackup } from "./backup";

let dir: string;
function today(day: number) {
  vi.setSystemTime(new Date(2026, 11, day, 12));
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "charges-"));
  vi.stubEnv("FINANCE_DB_PATH", join(dir, "live.db"));
  vi.useFakeTimers({ toFake: ["Date"] });
  today(22);
});
afterEach(() => {
  globalThis.__financeSqlite?.close();
  delete globalThis.__financeDb;
  delete globalThis.__financeSqlite;
  delete globalThis.__financeDbPath;
  delete globalThis.__financeDbInitialized;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function insertSubscription(generatedThrough: string | null = null) {
  const db = getDb();
  const now = new Date().toISOString();
  return db.insert(subscriptions).values({
    name: "Usage", amountCents: 700, currency: "USD", originalAmountCents: 100,
    billingCycle: "weekly", categoryId: db.select().from(categories).get()!.id,
    startDate: "2026-12-01", nextBillingDate: "2026-12-22", trialEndDate: "2026-12-08",
    createdAt: now, updatedAt: now, generatedThrough,
  }).returning().get();
}

function patch(handler: typeof changeCharge | typeof changeSubscription, id: number, body: object) {
  return handler(new Request("http://localhost", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: String(id) }) });
}

it("backfills only legacy subscriptions once and excludes trial days", () => {
  insertSubscription("");
  insertSubscription();
  const db = getDb();
  runMigrations(db);
  const rows = db.select().from(charges).all();
  expect(rows.map(r => r.dueDate)).toEqual(["2026-12-15", "2026-12-22"]);
  expect(rows.every(r => r.note === "迁移回填" && r.status === "paid" && r.currency === "USD")).toBe(true);
  runMigrations(db);
  expect(db.select().from(charges).all()).toEqual(rows);
  listSubscriptions();
  listSubscriptions();
  expect(db.select().from(charges).all()).toHaveLength(4);
});

it("locks in the old price before editing and never bills a cancellation gap", async () => {
  const { id } = insertSubscription();
  expect((await patch(changeSubscription, id, { amountCents: 900 })).status).toBe(200);
  expect(getDashboardData().summary.subscriptionTotals).toEqual({ paid: 0, pending: 1400, estimated: 900 });
  const db = getDb();
  const [first, second] = db.select().from(charges).all();
  expect((await patch(changeCharge, id + 1, { id: first.id, status: "paid" })).status).toBe(404);
  expect((await patch(changeCharge, id, { id: first.id, status: "paid", currency: "EUR",
    originalAmount: "1.25", amountYuan: "9.03" })).status).toBe(200);
  expect((await patch(changeCharge, id, { id: second.id, status: "skipped" })).status).toBe(200);
  await patch(changeSubscription, id, { status: "cancelled" });
  expect(getDashboardData().summary.subscriptionTotals).toEqual({ paid: 903, pending: 0, estimated: 0 });
  today(31);
  await patch(changeSubscription, id, { status: "active" });
  today(36);
  listSubscriptions();
  expect(db.select().from(charges).all()).toMatchObject([
    { currency: "EUR", amountCents: 903, originalAmountCents: 125, status: "paid" },
    { status: "skipped" },
    { dueDate: "2027-01-05", amountCents: 900, status: "pending" },
  ]);
  const backup = exportJsonBackup();
  db.delete(subscriptions).run();
  await restoreFromJsonBackup(backup, { confirm: true });
  expect(exportJsonBackup().data.charges).toEqual(backup.data.charges);
  backup.data.charges.push(backup.data.charges[0]);
  expect(validateJsonBackup(backup).ok).toBe(false);
});

it("retains a manual 31st anchor across a short month and price-only form submission", async () => {
  const { id } = insertSubscription();
  await patch(changeSubscription, id, { billingCycle: "monthly", nextBillingDate: "2027-01-31" });
  vi.setSystemTime(new Date(2027, 1, 2, 12));
  expect(listSubscriptions().items[0].nextBillingDate).toBe("2027-02-28");
  await patch(changeSubscription, id, { amountCents: 901, nextBillingDate: "2027-02-28" });
  await patch(changeSubscription, id, { note: "unchanged schedule" });
  vi.setSystemTime(new Date(2027, 2, 1, 12));
  expect(listSubscriptions().items[0].nextBillingDate).toBe("2027-03-31");
});

it("requires v2 charge history and cursors, and backfills cancelled v1 rows exactly like migration", async () => {
  insertSubscription("");
  getDb().update(subscriptions).set({ status: "cancelled", updatedAt: "2026-12-16T12:00:00Z" }).run();
  const v2 = exportJsonBackup();
  const data = v2.data;
  expect(validateJsonBackup({ ...v2, data: { ...data, charges: undefined } }).ok).toBe(false);
  const legacyRows = data.subscriptions.map(row => ({ ...row, generatedThrough: undefined }));
  expect(validateJsonBackup({ ...v2, data: { ...data, subscriptions: legacyRows } }).ok).toBe(false);
  const v1 = { ...v2, schemaVersion: 1, data: { ...data, subscriptions: legacyRows, charges: undefined } };
  expect(previewJsonRestore(v1)).toMatchObject({ ok: true, data: { willImport: { charges: 1 } } });
  await restoreFromJsonBackup(v1, { confirm: true });
  expect(exportJsonBackup().data.charges).toMatchObject([
    { status: "paid", note: "迁移回填", dueDate: "2026-12-15" },
  ]);
});

it("keeps CSV and invalid history reads side effect free and scopes valid history reads", async () => {
  const { GET: csv } = await import("@/app/api/export/subscriptions/route");
  const { GET: history } = await import("@/app/api/subscriptions/[id]/charges/route");
  const { id } = insertSubscription();
  insertSubscription();
  const req = new Request("http://localhost");
  expect((await csv(req)).status).toBe(200);
  expect((await history(req, { params: Promise.resolve({ id: "999" }) })).status).toBe(404);
  expect(getDb().select().from(charges).all()).toHaveLength(0);
  await history(req, { params: Promise.resolve({ id: String(id) }) });
  expect(getDb().select().from(charges).all()).toHaveLength(2);
});

it("enforces positive integer id, CSRF guard (403/415), and body size limit (413) on charge PATCH", async () => {
  const { id } = insertSubscription();
  const ctx = { params: Promise.resolve({ id: String(id) }) };

  for (const badId of ["0", "-1", "abc", "1.5"]) {
    const res = await changeCharge(
      new Request(`http://127.0.0.1:3000/api/subscriptions/${badId}/charges`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: 1, status: "paid" }),
      }),
      { params: Promise.resolve({ id: badId }) },
    );
    expect(res.status).toBe(400);
  }

  expect((await changeCharge(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${id}/charges`, {
      method: "PATCH",
      headers: {
        Host: "127.0.0.1:3000",
        Origin: "https://evil.example",
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: 1, status: "paid" }),
    }),
    ctx,
  )).status).toBe(403);

  expect((await changeCharge(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${id}/charges`, {
      method: "PATCH",
      headers: {
        Host: "127.0.0.1:3000",
        "Content-Type": "text/plain",
      },
      body: JSON.stringify({ id: 1, status: "paid" }),
    }),
    ctx,
  )).status).toBe(415);

  expect((await changeCharge(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${id}/charges`, {
      method: "PATCH",
      headers: {
        Host: "127.0.0.1:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: 1, status: "paid", pad: "x".repeat(17 * 1024) }),
    }),
    ctx,
  )).status).toBe(413);
});
