import crypto from "node:crypto";
import fs, { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getAnnual } from "@/app/api/annual/route";
import { GET as getBudgets, PUT as putBudgets } from "@/app/api/budgets/route";
import { DELETE as deleteBudget } from "@/app/api/budgets/[id]/route";
import { DELETE as deleteCategory } from "@/app/api/categories/[id]/route";
import { POST as createCategoryRoute } from "@/app/api/categories/route";
import { GET as getDashboard } from "@/app/api/dashboard/route";
import { ensurePresetCategories, getDb, runMigrations } from "@/db";
import * as schema from "@/db/schema";
import { budgets, categories, charges, purchases, subscriptions } from "@/db/schema";

let tempDir: string;

function resetDbSingleton() {
  globalThis.__financeSqlite?.close();
  delete globalThis.__financeDb;
  delete globalThis.__financeSqlite;
  delete globalThis.__financeDbPath;
  delete globalThis.__financeDbInitialized;
}

beforeEach(() => {
  tempDir = fsMkdtemp();
  vi.stubEnv("FINANCE_DB_PATH", join(tempDir, "test.db"));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0));
  resetDbSingleton();
});

function fsMkdtemp() {
  return mkdtempSync(join(tmpdir(), "finance-stats-api-"));
}

afterEach(() => {
  resetDbSingleton();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("budgets API and category cascade", () => {
  it("supports single upsert, batch save/clear, deletion, resolved month lookup, and cascades on category delete", async () => {
    const db = getDb();
    const cats = db.select().from(categories).all();
    const foodCat = cats.find((c) => c.name === "餐饮")!;

    // Create a custom category so we can test category deletion cascade
    const createCatRes = await createCategoryRoute(
      new Request("http://localhost/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "临时测试分类", color: "#ef4444" }),
      }),
    );
    expect(createCatRes.status).toBe(201);
    const { category: customCat } = await createCatRes.json();

    // Cross-site blocked
    const crossSiteRes = await putBudgets(
      new Request("http://127.0.0.1:3000/api/budgets", {
        method: "PUT",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ categoryId: null, month: null, amountYuan: "5000" }),
      }),
    );
    expect(crossSiteRes.status).toBe(403);

    // Single upsert total default
    const putDefaultRes = await putBudgets(
      new Request("http://localhost/api/budgets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId: null, month: null, amountYuan: "5000" }),
      }),
    );
    expect(putDefaultRes.status).toBe(200);

    // Batch upsert for 2026-12 overrides
    const batchRes = await putBudgets(
      new Request("http://localhost/api/budgets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month: "2026-12",
          items: [
            { categoryId: null, amountYuan: "6000" },
            { categoryId: foodCat.id, amountYuan: "1500" },
            { categoryId: customCat.id, amountYuan: "800" },
          ],
        }),
      }),
    );
    expect(batchRes.status).toBe(200);
    const batchData = await batchRes.json();
    expect(batchData.budgets).toHaveLength(4);

    // GET with ?month=2026-12 returns resolved override
    const getDecRes = await getBudgets(new Request("http://localhost/api/budgets?month=2026-12"));
    expect(getDecRes.status).toBe(200);
    const decData = await getDecRes.json();
    expect(decData.resolved.total).toMatchObject({ amountCents: 600000, source: "override" });
    expect(decData.resolved.byCategory[foodCat.id]).toMatchObject({
      amountCents: 150000,
      source: "override",
    });

    // GET with ?month=2026-11 falls back to default for total
    const getNovRes = await getBudgets(new Request("http://localhost/api/budgets?month=2026-11"));
    const novData = await getNovRes.json();
    expect(novData.resolved.total).toMatchObject({ amountCents: 500000, source: "default" });
    expect(novData.resolved.byCategory[foodCat.id]).toBeNull();

    // Deleting custom category cascades and removes its budget row without FK error
    const delCatRes = await deleteCategory(
      new Request(`http://localhost/api/categories/${customCat.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: String(customCat.id) }) },
    );
    expect(delCatRes.status).toBe(200);

    // Delete December total override by id
    const decTotalRow = decData.budgets.find(
      (b: { categoryId: number | null; month: string | null }) =>
        b.categoryId === null && b.month === "2026-12",
    );
    const delBudgetRes = await deleteBudget(
      new Request(`http://localhost/api/budgets/${decTotalRow.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: String(decTotalRow.id) }) },
    );
    expect(delBudgetRes.status).toBe(200);
    const afterDelete = await delBudgetRes.json();
    expect(afterDelete.budgets).toHaveLength(2);
  });
});

describe("SQL-backed dashboard range and annual summary API", () => {
  it("computes dashboard range, dual budgets, comparisons, and /annual rankings from SQLite", async () => {
    const db = getDb();
    const cats = db.select().from(categories).all();
    const foodCat = cats.find((c) => c.name === "餐饮")!;
    const aiCat = cats.find((c) => c.name === "AI 服务")!;
    const digitalCat = cats.find((c) => c.name === "数码")!;
    const now = "2026-12-22T00:00:00.000Z";

    // Set total monthly budget ¥3,000 default + 餐饮 ¥1,000 Dec override
    await putBudgets(
      new Request("http://localhost/api/budgets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month: null,
          items: [{ categoryId: null, amountYuan: "3000" }],
        }),
      }),
    );
    await putBudgets(
      new Request("http://localhost/api/budgets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month: "2026-12",
          items: [{ categoryId: foodCat.id, amountYuan: "1000" }],
        }),
      }),
    );

    // Insert 12 purchases in 2026 + 2 in 2025
    const purchaseValues = [];
    for (let i = 1; i <= 12; i += 1) {
      purchaseValues.push({
        name: `2026采购-${i}`,
        provider: i <= 6 ? "京东" : "美团",
        paymentMethod: "微信",
        currency: "CNY",
        originalAmountCents: i * 10000,
        amountCents: i * 10000,
        categoryId: i === 12 ? foodCat.id : digitalCat.id,
        purchaseDate: i === 12 ? "2026-12-05" : `2026-${String(i).padStart(2, "0")}-10`,
        channel: "线上",
        note: "",
        createdAt: now,
        updatedAt: now,
      });
    }
    purchaseValues.push(
      {
        name: "2026年11月餐饮",
        provider: "美团",
        paymentMethod: "微信",
        currency: "CNY",
        originalAmountCents: 60000,
        amountCents: 60000,
        categoryId: foodCat.id,
        purchaseDate: "2026-11-15",
        channel: "线上",
        note: "",
        createdAt: now,
        updatedAt: now,
      },
      {
        name: "2025年12月餐饮",
        provider: "淘宝",
        paymentMethod: "支付宝",
        currency: "CNY",
        originalAmountCents: 40000,
        amountCents: 40000,
        categoryId: foodCat.id,
        purchaseDate: "2025-12-10",
        channel: "线上",
        note: "",
        createdAt: now,
        updatedAt: now,
      },
    );
    db.insert(purchases).values(purchaseValues).run();

    // Subscription billing on the 10th & 25th
    const [sub] = db
      .insert(subscriptions)
      .values({
        name: "AI Pro",
        provider: "OpenAI",
        paymentMethod: "信用卡",
        currency: "CNY",
        originalAmountCents: 150000,
        amountCents: 150000,
        autoRenew: true,
        billingCycle: "monthly",
        startDate: "2026-11-25",
        nextBillingDate: "2026-12-25",
        status: "active",
        categoryId: aiCat.id,
        note: "",
        createdAt: now,
        updatedAt: now,
        generatedThrough: "2026-12-22",
      })
      .returning()
      .all();

    db.insert(charges)
      .values([
        {
          subscriptionId: sub.id,
          dueDate: "2026-11-25",
          status: "paid",
          currency: "CNY",
          originalAmountCents: 150000,
          amountCents: 150000,
          paidAt: "2026-11-25T00:00:00.000Z",
          note: "",
          createdAt: now,
          updatedAt: now,
        },
        {
          subscriptionId: sub.id,
          dueDate: "2026-12-10",
          status: "paid",
          currency: "CNY",
          originalAmountCents: 150000,
          amountCents: 150000,
          paidAt: "2026-12-10T00:00:00.000Z",
          note: "",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 1. Dashboard this_month (2026-12):
    // Purchases = 120000 (1200元), Paid charge = 150000 (1500元), Estimated Dec 25 = 150000 (1500元)
    // Paid used = 270000 / 300000 = 90% -> warning
    // WithEstimated = 420000 / 300000 = 140% -> exceeded
    const decRes = await getDashboard(new Request("http://localhost/api/dashboard?preset=this_month"));
    expect(decRes.status).toBe(200);
    const decJson = await decRes.json();
    expect(decJson.summary.isIncompleteMonth).toBe(true);
    expect(decJson.summary.budget.paid).toMatchObject({
      budgetCents: 300000,
      usedCents: 270000,
      remainingCents: 30000,
      usagePercent: 90,
      dailyAvailableCents: 3000,
      alertLevel: "warning",
    });
    expect(decJson.summary.budget.withEstimated).toMatchObject({
      budgetCents: 300000,
      usedCents: 420000,
      remainingCents: -120000,
      usagePercent: 140,
      dailyAvailableCents: 0,
      alertLevel: "exceeded",
    });

    // Category budget for 餐饮 = 120000 / 100000 = 120% -> exceeded
    const foodRow = decJson.summary.categoryBreakdown.find(
      (c: { categoryId: number }) => c.categoryId === foodCat.id,
    );
    expect(foodRow.budget.paid.alertLevel).toBe("exceeded");
    expect(foodRow.comparison.yoy.displayPercent).toBe("+200%");

    // 2. Dashboard last_month (2026-11): completed month -> isIncompleteMonth=false, dailyAvailable=null
    const novRes = await getDashboard(new Request("http://localhost/api/dashboard?preset=last_month"));
    expect(novRes.status).toBe(200);
    const novJson = await novRes.json();
    expect(novJson.summary.isIncompleteMonth).toBe(false);
    expect(novJson.summary.budget.paid.dailyAvailableCents).toBeNull();
    // YoY baseline for 2025-11 is 0 -> "—"
    expect(novJson.summary.comparisons.total.yoy.displayPercent).toBe("—");

    // 3. Dashboard invalid query params -> 400
    expect(
      (await getDashboard(new Request("http://localhost/api/dashboard?from=2026-12-20&to=2026-12-01"))).status,
    ).toBe(400);

    // 3b. Sub-month custom range returns daily monthlyTrend; cross-month returns monthly
    const subMonthRes = await getDashboard(
      new Request("http://localhost/api/dashboard?preset=custom&from=2026-12-01&to=2026-12-15"),
    );
    expect(subMonthRes.status).toBe(200);
    const subMonthJson = await subMonthRes.json();
    expect(subMonthJson.summary.trendGranularity).toBe("day");
    expect(subMonthJson.summary.monthlyTrend).toHaveLength(15);
    expect(
      subMonthJson.summary.monthlyTrend.reduce(
        (sum: number, p: { totalCents: number }) => sum + p.totalCents,
        0,
      ),
    ).toBe(270000);

    const crossMonthRes = await getDashboard(
      new Request("http://localhost/api/dashboard?preset=custom&from=2026-11-15&to=2026-12-15"),
    );
    expect(crossMonthRes.status).toBe(200);
    const crossMonthJson = await crossMonthRes.json();
    expect(crossMonthJson.summary.trendGranularity).toBe("month");
    expect(crossMonthJson.summary.monthlyTrend).toHaveLength(2);
    expect(crossMonthJson.summary.monthlyTrend.map((m: { month: string }) => m.month)).toEqual([
      "2026-11",
      "2026-12",
    ]);

    // 4. Annual endpoint /api/annual?year=2026
    const annualRes = await getAnnual(new Request("http://localhost/api/annual?year=2026"));
    expect(annualRes.status).toBe(200);
    const annualJson = await annualRes.json();
    expect(annualJson.summary.year).toBe(2026);
    expect(annualJson.summary.purchaseCount).toBe(13); // 12 + Nov 2026 purchase
    // Paid subscription total = Nov 25 (150000) + Dec 10 (150000) = 300000
    expect(annualJson.summary.subscriptionPaidTotalCents).toBe(300000);
    expect(annualJson.summary.topPurchases).toHaveLength(10);
    expect(annualJson.summary.topPurchases[0].amountCents).toBe(120000);
    expect(annualJson.summary.monthlyTrend).toHaveLength(12);
    expect(annualJson.availableYears).toContain(2026);
    expect(annualJson.availableYears).toContain(2025);
  });
});

describe("Drizzle migration 0005 upgrade and fresh database initialization", () => {
  it("initializes a fresh empty database with all tables and composite indexes", () => {
    const db = getDb();
    expect(db.select().from(categories).all()).toHaveLength(10);
    expect(db.select().from(budgets).all()).toEqual([]);

    const sqlite = globalThis.__financeSqlite!;
    const indexes = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all() as Array<{ name: string }>;
    const indexNames = new Set(indexes.map((i) => i.name));
    expect(indexNames.has("budgets_budget_key_unique")).toBe(true);
    expect(indexNames.has("idx_budgets_month")).toBe(true);
    expect(indexNames.has("idx_budgets_category")).toBe(true);
    expect(indexNames.has("idx_charges_date_status")).toBe(true);
    expect(indexNames.has("idx_purchases_date_category")).toBe(true);
    expect(indexNames.has("idx_purchases_date_amount")).toBe(true);
  });

  it("upgrades a main-branch (0004) database cleanly to 0005 without losing existing data", () => {
    const legacyDbPath = join(tempDir, "main-0004.db");
    const rawSqlite = new Database(legacyDbPath);
    rawSqlite.pragma("foreign_keys = ON");

    // Simulate a database migrated only through 0004 (main branch) with existing records
    const migrationTags = [
      "0000_handy_stellaris.sql",
      "0001_payment_details.sql",
      "0002_subscription_charges.sql",
      "0003_billing_anchor.sql",
      "0004_notify_settings_and_log.sql",
    ];
    for (const file of migrationTags) {
      const sqlText = fs.readFileSync(join(process.cwd(), "drizzle", file), "utf8");
      for (const stmt of sqlText.split("--> statement-breakpoint")) {
        const trimmed = stmt.trim();
        if (trimmed) rawSqlite.exec(trimmed);
      }
    }
    rawSqlite.exec(`
      CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
        id SERIAL PRIMARY KEY,
        hash text NOT NULL,
        created_at numeric
      );
    `);
    const journal = JSON.parse(
      fs.readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; when: number; tag: string }> };
    for (const entry of journal.entries.filter((e) => e.idx <= 4)) {
      const content = fs.readFileSync(join(process.cwd(), "drizzle", `${entry.tag}.sql`), "utf8");
      const hash = crypto.createHash("sha256").update(content).digest("hex");
      rawSqlite
        .prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)')
        .run(hash, entry.when);
    }

    const legacyDrizzle = drizzle(rawSqlite, { schema });
    ensurePresetCategories(legacyDrizzle);
    const [cat] = legacyDrizzle.select().from(categories).all();
    const now = "2026-12-20T00:00:00.000Z";
    legacyDrizzle
      .insert(purchases)
      .values({
        name: "旧版咖啡",
        provider: "瑞幸",
        paymentMethod: "微信",
        currency: "CNY",
        originalAmountCents: 2800,
        amountCents: 2800,
        categoryId: cat.id,
        purchaseDate: "2026-12-20",
        channel: "线下",
        note: "",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    rawSqlite.close();

    // Point runtime to the 0004 DB and run app migrations -> 0005 applies cleanly
    vi.stubEnv("FINANCE_DB_PATH", legacyDbPath);
    resetDbSingleton();

    const upgradedDb = getDb();
    expect(upgradedDb.select().from(purchases).all()).toHaveLength(1);
    expect(upgradedDb.select().from(purchases).all()[0].name).toBe("旧版咖啡");
    expect(upgradedDb.select().from(budgets).all()).toEqual([]);

    // Re-running migrations is idempotent and keeps data intact
    runMigrations(upgradedDb);
    migrate(upgradedDb, { migrationsFolder: join(process.cwd(), "drizzle") });
    expect(upgradedDb.select().from(purchases).all()).toHaveLength(1);
  });
});

describe("month-end 31st billing anchor preservation across February", () => {
  it("returns to the 31st in March after clamping to Feb 28 even when billingAnchor is null", async () => {
    vi.setSystemTime(new Date(2026, 1, 15, 12, 0, 0)); // 2026-02-15
    const db = getDb();
    const [cat] = db.select().from(categories).all();
    const now = "2026-02-15T00:00:00.000Z";

    db.insert(subscriptions)
      .values({
        name: "月末扣费订阅",
        provider: "Test",
        paymentMethod: "信用卡",
        currency: "CNY",
        originalAmountCents: 10000,
        amountCents: 10000,
        autoRenew: true,
        billingCycle: "monthly",
        intervalMonths: 1,
        billingAnchor: null,
        generatedThrough: null,
        startDate: "2025-12-15",
        nextBillingDate: "2026-01-31",
        status: "active",
        categoryId: cat.id,
        note: "",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Exact day 2026-03-31 must receive the estimated charge, NOT 2026-03-28
    const mar31Res = await getDashboard(
      new Request("http://localhost/api/dashboard?preset=custom&from=2026-03-31&to=2026-03-31"),
    );
    expect(mar31Res.status).toBe(200);
    expect((await mar31Res.json()).summary.subscriptionTotals).toEqual({
      paid: 0,
      pending: 0,
      estimated: 10000,
    });

    const mar28Res = await getDashboard(
      new Request("http://localhost/api/dashboard?preset=custom&from=2026-03-28&to=2026-03-28"),
    );
    expect(mar28Res.status).toBe(200);
    expect((await mar28Res.json()).summary.subscriptionTotals).toEqual({
      paid: 0,
      pending: 0,
      estimated: 0,
    });

    // Feb clamps to 28th while March returns to 31st across both dashboard and annual endpoints
    const feb28Res = await getDashboard(
      new Request("http://localhost/api/dashboard?preset=custom&from=2026-02-28&to=2026-02-28"),
    );
    expect((await feb28Res.json()).summary.subscriptionTotals).toEqual({
      paid: 0,
      pending: 0,
      estimated: 10000,
    });

    const annualRes = await getAnnual(new Request("http://localhost/api/annual?year=2026"));
    const annualJson = await annualRes.json();
    // 2026-01 has 1 pending (Jan 31 synced on Feb 15); Feb 28 + Mar 31..Dec 31 = 11 estimated
    expect(annualJson.summary.subscriptionTotals).toEqual({
      paid: 0,
      pending: 10000,
      estimated: 110000,
    });
  });
});
