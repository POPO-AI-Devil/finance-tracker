import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as exportPurchases } from "@/app/api/export/purchases/route";
import { GET as exportSubscriptions } from "@/app/api/export/subscriptions/route";
import { POST as batchPurchasesPreview } from "@/app/api/purchases/batch/preview/route";
import { POST as batchPurchases } from "@/app/api/purchases/batch/route";
import { GET as listPurchasesApi, POST as createPurchaseApi } from "@/app/api/purchases/route";
import { POST as batchSubscriptionsPreview } from "@/app/api/subscriptions/batch/preview/route";
import { POST as batchSubscriptions } from "@/app/api/subscriptions/batch/route";
import { GET as listSubscriptionsApi } from "@/app/api/subscriptions/route";
import { getDb } from "@/db";
import { categories, charges, purchases, subscriptions } from "@/db/schema";

const dir = mkdtempSync(join(tmpdir(), "finance-batch-page-"));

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

function jsonPost(url: string, body: unknown, extraHeaders?: Record<string, string>) {
  return new Request(url, {
    method: "POST",
    headers: {
      Host: "127.0.0.1:3000",
      Origin: "http://127.0.0.1:3000",
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

describe("purchases server pagination, extended filters, and CSV export parity", () => {
  it("paginates purchases server-side, aggregates totalCents across all pages, and exports full filtered set", async () => {
    const db = getDb();
    db.delete(purchases).run();
    const cats = db.select().from(categories).all();
    const catA = cats[0];
    const catB = cats[1];
    const now = new Date().toISOString();

    const rows = Array.from({ length: 65 }, (_, idx) => {
      const i = idx + 1;
      const day = String(((i - 1) % 28) + 1).padStart(2, "0");
      return {
        name: `商品 ${i}`,
        provider: i <= 55 ? "OpenAI" : "Apple",
        paymentMethod: i <= 60 ? "信用卡" : "支付宝",
        currency: "CNY",
        originalAmountCents: i * 100,
        amountCents: i * 100,
        categoryId: i <= 55 ? catA.id : catB.id,
        purchaseDate: `2026-12-${day}`,
        channel: "官网/App",
        note: i % 2 === 0 ? "报销凭证" : "日常开销",
        createdAt: now,
        updatedAt: now,
      };
    });
    db.insert(purchases).values(rows).run();

    // Default pageSize=50 returns 50 items, totalCount=65, totalCents=sum(1..65)*100=214500
    const page1Res = await listPurchasesApi(new Request("http://localhost/api/purchases"));
    expect(page1Res.status).toBe(200);
    const page1 = await page1Res.json();
    expect(page1.purchases).toHaveLength(50);
    expect(page1.totalCount).toBe(65);
    expect(page1.totalPages).toBe(2);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(50);
    expect(page1.totalCents).toBe(214500);

    // Page 2 returns remaining 15 items with same aggregate totalCents
    const page2Res = await listPurchasesApi(new Request("http://localhost/api/purchases?page=2"));
    const page2 = await page2Res.json();
    expect(page2.purchases).toHaveLength(15);
    expect(page2.totalCents).toBe(214500);

    // Out-of-range page clamps to totalPages
    const clampedRes = await listPurchasesApi(
      new Request("http://localhost/api/purchases?page=99&pageSize=20"),
    );
    const clamped = await clampedRes.json();
    expect(clamped.page).toBe(4);
    expect(clamped.purchases).toHaveLength(5);

    // Combined extended filters: paymentMethod=信用卡, note=报销, amount 10..50, date range
    // Matches even i in [10..50] -> 21 items (10,12,...,50), sum = 63000
    const filteredRes = await listPurchasesApi(
      new Request(
        "http://localhost/api/purchases?paymentMethod=%E4%BF%A1%E7%94%A8%E5%8D%A1&note=%E6%8A%A5%E9%94%80&minAmount=10&maxAmount=50&startDate=2026-12-01&endDate=2026-12-31&pageSize=10&page=2",
      ),
    );
    const filtered = await filteredRes.json();
    expect(filtered.purchases).toHaveLength(10);
    expect(filtered.totalCount).toBe(21);
    expect(filtered.totalPages).toBe(3);
    expect(filtered.totalCents).toBe(63000);

    // CSV export ignores page/pageSize and exports all 21 matching records
    const exportRes = await exportPurchases(
      new Request(
        "http://localhost/api/export/purchases?paymentMethod=%E4%BF%A1%E7%94%A8%E5%8D%A1&note=%E6%8A%A5%E9%94%80&minAmount=10&maxAmount=50&startDate=2026-12-01&endDate=2026-12-31&page=2&pageSize=10",
      ),
    );
    expect(exportRes.status).toBe(200);
    const csvLines = (await exportRes.text()).slice(1).trim().split("\r\n").slice(1);
    expect(csvLines).toHaveLength(21);
  });
});

describe("subscriptions extended filters and batch operations with request-guard & rollback", () => {
  it("filters subscriptions by search, categoryId, and expired status in API and CSV export", async () => {
    const db = getDb();
    db.delete(subscriptions).run();
    const cats = db.select().from(categories).all();
    const catA = cats[0];
    const catB = cats[1];
    const now = new Date().toISOString();

    db.insert(subscriptions)
      .values([
        {
          name: "Expired Cloud",
          provider: "阿里云",
          amountCents: 36000,
          originalAmountCents: 36000,
          categoryId: catA.id,
          billingCycle: "yearly",
          startDate: "2025-12-01",
          nextBillingDate: "2026-12-01",
          status: "active",
          autoRenew: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "Active AI",
          provider: "OpenAI",
          amountCents: 14500,
          originalAmountCents: 14500,
          categoryId: catB.id,
          billingCycle: "monthly",
          startDate: "2026-11-01",
          nextBillingDate: "2027-01-01",
          status: "active",
          autoRenew: true,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const expiredRes = await listSubscriptionsApi(
      new Request(`http://localhost/api/subscriptions?status=expired&categoryId=${catA.id}&search=Cloud`),
    );
    expect(expiredRes.status).toBe(200);
    const expiredPayload = await expiredRes.json();
    expect(expiredPayload.subscriptions).toHaveLength(1);
    expect(expiredPayload.subscriptions[0].name).toBe("Expired Cloud");

    const exportRes = await exportSubscriptions(
      new Request(`http://localhost/api/export/subscriptions?status=expired&categoryId=${catA.id}&search=Cloud`),
    );
    expect(exportRes.status).toBe(200);
    const csvRows = (await exportRes.text()).slice(1).trim().split("\r\n").slice(1);
    expect(csvRows).toHaveLength(1);
    expect(csvRows[0]).toContain("Expired Cloud");
  });

  it("enforces request-guard and executes batch category update & delete atomically with rollback", async () => {
    const db = getDb();
    db.delete(purchases).run();
    db.delete(subscriptions).run();
    const cats = db.select().from(categories).all();
    const catA = cats[0];
    const catB = cats[1];
    const now = new Date().toISOString();

    // Request guard checks across write routes
    expect(
      (
        await createPurchaseApi(
          new Request("http://127.0.0.1:3000/api/purchases", {
            method: "POST",
            headers: { Host: "127.0.0.1:3000" },
            body: "{}",
          }),
        )
      ).status,
    ).toBe(415);

    expect(
      (
        await batchPurchases(
          jsonPost("http://127.0.0.1:3000/api/purchases/batch", { action: "delete", ids: [1], confirm: true }, {
            "Sec-Fetch-Site": "cross-site",
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await batchSubscriptionsPreview(
          jsonPost("http://127.0.0.1:3000/api/subscriptions/batch/preview", { action: "delete", ids: [1] }, {
            Origin: "https://evil.example",
          }),
        )
      ).status,
    ).toBe(403);

    // Seed 2 purchases and test preview + atomic rollback + commit
    const insertedPurchases = db
      .insert(purchases)
      .values([
        {
          name: "Batch P1",
          amountCents: 1200,
          originalAmountCents: 1200,
          categoryId: catA.id,
          purchaseDate: "2026-12-20",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "Batch P2",
          amountCents: 2300,
          originalAmountCents: 2300,
          categoryId: catB.id,
          purchaseDate: "2026-12-21",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .returning()
      .all();
    const pIds = insertedPurchases.map((p) => p.id);

    const previewCatRes = await batchPurchasesPreview(
      jsonPost("http://127.0.0.1:3000/api/purchases/batch/preview", {
        action: "updateCategory",
        ids: pIds,
        categoryId: catB.id,
      }),
    );
    expect(previewCatRes.status).toBe(200);
    expect(await previewCatRes.json()).toMatchObject({
      action: "updateCategory",
      affectedCount: 2,
      changedCount: 1,
      unchangedCount: 1,
      totalAmountCents: 3500,
      targetCategoryId: catB.id,
    });

    // Missing ID forces rollback: Batch P1 must remain in catA
    const rollbackRes = await batchPurchases(
      jsonPost("http://127.0.0.1:3000/api/purchases/batch", {
        action: "updateCategory",
        ids: [pIds[0], 999999],
        categoryId: catB.id,
      }),
    );
    expect(rollbackRes.status).toBe(404);
    expect(
      db.select().from(purchases).all().find((p) => p.id === pIds[0])?.categoryId,
    ).toBe(catA.id);

    // Valid batch updateCategory succeeds
    const commitCatRes = await batchPurchases(
      jsonPost("http://127.0.0.1:3000/api/purchases/batch", {
        action: "updateCategory",
        ids: pIds,
        categoryId: catB.id,
      }),
    );
    expect(commitCatRes.status).toBe(200);
    expect(await commitCatRes.json()).toMatchObject({ updatedCount: 2, categoryId: catB.id });
    expect(db.select().from(purchases).all().every((p) => p.categoryId === catB.id)).toBe(true);

    // Batch delete requires confirm: true
    const noConfirmRes = await batchPurchases(
      jsonPost("http://127.0.0.1:3000/api/purchases/batch", {
        action: "delete",
        ids: pIds,
      }),
    );
    expect(noConfirmRes.status).toBe(400);

    const delRes = await batchPurchases(
      jsonPost("http://127.0.0.1:3000/api/purchases/batch", {
        action: "delete",
        ids: pIds,
        confirm: true,
      }),
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toMatchObject({ deletedCount: 2 });
    expect(db.select().from(purchases).all()).toHaveLength(0);

    const afterDeleteList = await (await listPurchasesApi(new Request("http://localhost/api/purchases"))).json();
    expect(afterDeleteList.latestPurchase).toBeNull();

    // Subscription batch delete preview counts cascade charges and rolls back on missing ID
    const [sub] = db
      .insert(subscriptions)
      .values({
        name: "Batch Sub",
        amountCents: 1000,
        originalAmountCents: 1000,
        categoryId: catA.id,
        billingCycle: "monthly",
        startDate: "2026-11-01",
        nextBillingDate: "2026-12-01",
        status: "active",
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all();
    db.insert(charges)
      .values({
        subscriptionId: sub.id,
        dueDate: "2026-12-01",
        status: "pending",
        currency: "CNY",
        originalAmountCents: 1000,
        amountCents: 1000,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const subPreviewRes = await batchSubscriptionsPreview(
      jsonPost("http://127.0.0.1:3000/api/subscriptions/batch/preview", {
        action: "delete",
        ids: [sub.id],
      }),
    );
    expect(subPreviewRes.status).toBe(200);
    expect(await subPreviewRes.json()).toMatchObject({
      affectedCount: 1,
      chargeCount: 1,
    });

    const subRollbackRes = await batchSubscriptions(
      jsonPost("http://127.0.0.1:3000/api/subscriptions/batch", {
        action: "delete",
        ids: [sub.id, 888888],
        confirm: true,
      }),
    );
    expect(subRollbackRes.status).toBe(404);
    expect(db.select().from(charges).all()).toHaveLength(1);

    const subDelRes = await batchSubscriptions(
      jsonPost("http://127.0.0.1:3000/api/subscriptions/batch", {
        action: "delete",
        ids: [sub.id],
        confirm: true,
      }),
    );
    expect(subDelRes.status).toBe(200);
    expect(await subDelRes.json()).toMatchObject({ deletedCount: 1, deletedChargeCount: 1 });
    expect(db.select().from(subscriptions).all()).toHaveLength(0);
    expect(db.select().from(charges).all()).toHaveLength(0);
  });
});
