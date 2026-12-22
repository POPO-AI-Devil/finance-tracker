import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET as dashboard } from "@/app/api/dashboard/route";
import { GET as exportSubscriptions } from "@/app/api/export/subscriptions/route";
import { GET as list } from "@/app/api/subscriptions/route";
import { DELETE, PATCH } from "@/app/api/subscriptions/[id]/route";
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
      new Request(url + "/" + row.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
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

it("exports filtered subscriptions CSV matching active, dueSoon, cancelled, and provider filters", async () => {
  const db = getDb();
  db.delete(subscriptions).run();
  const [category] = db.select().from(categories).all();
  const now = new Date().toISOString();

  // Today is 2026-12-22
  db.insert(subscriptions).values([
    {
      name: "OpenAI Due Soon",
      provider: "OpenAI",
      amountCents: 14500,
      originalAmountCents: 14500,
      categoryId: category.id,
      billingCycle: "monthly",
      startDate: "2026-11-25",
      nextBillingDate: "2026-12-25",
      status: "active",
      autoRenew: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      name: "OpenAI Cancelled",
      provider: "OpenAI",
      amountCents: 7200,
      originalAmountCents: 7200,
      categoryId: category.id,
      billingCycle: "monthly",
      startDate: "2026-01-10",
      nextBillingDate: "2026-12-25",
      status: "cancelled",
      autoRenew: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      name: "OpenAI Expired",
      provider: "OpenAI",
      amountCents: 5000,
      originalAmountCents: 5000,
      categoryId: category.id,
      billingCycle: "monthly",
      startDate: "2026-01-10",
      nextBillingDate: "2026-12-10",
      status: "active",
      autoRenew: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      name: "Apple Later",
      provider: "Apple",
      amountCents: 2100,
      originalAmountCents: 2100,
      categoryId: category.id,
      billingCycle: "monthly",
      startDate: "2026-01-15",
      nextBillingDate: "2027-01-15",
      status: "active",
      autoRenew: true,
      createdAt: now,
      updatedAt: now,
    },
  ]).run();

  async function csvRows(query: string): Promise<string[]> {
    const res = await exportSubscriptions(
      new Request(`http://localhost/api/export/subscriptions${query}`),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    // Strip UTF-8 BOM and header row
    return text.slice(1).trim().split("\r\n").slice(1);
  }

  expect(await csvRows("?provider=OpenAI&status=cancelled")).toHaveLength(1);
  expect((await csvRows("?provider=OpenAI&status=cancelled"))[0]).toContain("OpenAI Cancelled");

  expect(await csvRows("?provider=OpenAI&status=dueSoon")).toHaveLength(1);
  expect((await csvRows("?provider=OpenAI&status=dueSoon"))[0]).toContain("OpenAI Due Soon");

  const activeAll = await csvRows("?status=active");
  expect(activeAll.map((r) => r.split(",")[0])).toEqual(["OpenAI Due Soon", "Apple Later"]);

  expect(await csvRows("?provider=OpenAI")).toHaveLength(3);

  const badRes = await exportSubscriptions(
    new Request("http://localhost/api/export/subscriptions?status=invalid"),
  );
  expect(badRes.status).toBe(400);
});

it("rejects non-numeric categoryId and non-string note on subscription PATCH with 400", async () => {
  const db = getDb();
  const cats = db.select().from(categories).all();
  const targetCat = cats[1] ?? cats[0];
  const now = new Date().toISOString();
  const [row] = db.insert(subscriptions).values({
    name: "Strict Sub",
    amountCents: 3000,
    originalAmountCents: 3000,
    categoryId: targetCat.id,
    billingCycle: "monthly",
    startDate: "2026-12-01",
    nextBillingDate: "2027-01-01",
    status: "active",
    note: "保留订阅备注",
    createdAt: now,
    updatedAt: now,
  }).returning().all();

  for (const invalidPatch of [
    { categoryId: true },
    { categoryId: "1" },
    { note: 123 },
    { note: null },
    { nextBillingDate: 123 },
  ]) {
    const res = await PATCH(
      new Request(`${url}/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(invalidPatch),
      }),
      { params: Promise.resolve({ id: String(row.id) }) },
    );
    expect(res.status).toBe(400);
  }

  const listRes = await list(new Request(url));
  const stored = (await listRes.json()).subscriptions.find((s: { id: number }) => s.id === row.id);
  expect(stored).toMatchObject({
    categoryId: targetCat.id,
    note: "保留订阅备注",
    nextBillingDate: "2027-01-01",
  });
});

it("guards subscription PATCH and DELETE against cross-site (403), non-JSON (415), and oversized bodies (413)", async () => {
  const db = getDb();
  const [cat] = db.select().from(categories).all();
  const now = new Date().toISOString();
  const [row] = db.insert(subscriptions).values({
    name: "Guard Sub",
    amountCents: 1000,
    originalAmountCents: 1000,
    categoryId: cat.id,
    billingCycle: "monthly",
    startDate: "2026-12-01",
    nextBillingDate: "2027-01-01",
    status: "active",
    createdAt: now,
    updatedAt: now,
  }).returning().all();

  const ctx = { params: Promise.resolve({ id: String(row.id) }) };

  expect((await PATCH(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${row.id}`, {
      method: "PATCH",
      headers: {
        Host: "127.0.0.1:3000",
        Origin: "https://evil.example",
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "cancelled" }),
    }),
    ctx,
  )).status).toBe(403);

  expect((await PATCH(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${row.id}`, {
      method: "PATCH",
      headers: {
        Host: "127.0.0.1:3000",
        Origin: "http://127.0.0.1:3000",
        "Content-Type": "text/plain",
      },
      body: JSON.stringify({ status: "cancelled" }),
    }),
    ctx,
  )).status).toBe(415);

  expect((await PATCH(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${row.id}`, {
      method: "PATCH",
      headers: {
        Host: "127.0.0.1:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ note: "x".repeat(17 * 1024) }),
    }),
    ctx,
  )).status).toBe(413);

  expect((await DELETE(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${row.id}`, {
      method: "DELETE",
      headers: {
        Host: "127.0.0.1:3000",
        Origin: "https://evil.example",
        "Sec-Fetch-Site": "cross-site",
      },
    }),
    ctx,
  )).status).toBe(403);

  expect((await DELETE(
    new Request(`http://127.0.0.1:3000/api/subscriptions/${row.id}`, {
      method: "DELETE",
      headers: {
        Host: "127.0.0.1:3000",
        Origin: "http://127.0.0.1:3000",
        "Sec-Fetch-Site": "same-origin",
      },
    }),
    ctx,
  )).status).toBe(200);
});
