import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listBackupsApi, POST as createBackupApi } from "@/app/api/backups/route";
import { GET as downloadBackupApi } from "@/app/api/backups/[filename]/route";
import { POST as previewRestoreApi } from "@/app/api/backups/restore/preview/route";
import { POST as restoreBackupApi } from "@/app/api/backups/restore/route";
import { GET as exportJsonApi } from "@/app/api/export/json/route";
import { getDb, getSqlite } from "@/db";
import { categories, purchases, subscriptions } from "@/db/schema";
import { register as registerInstrumentation } from "@/instrumentation";
import {
  AUTO_BACKUP_INTERVAL_MS,
  createSnapshot,
  ensureDailySnapshot,
  exportJsonBackup,
  getBackupKeepCount,
  getBackupsDir,
  JSON_BACKUP_SCHEMA_VERSION,
  listSnapshots,
  MAX_RESTORE_BODY_BYTES,
  pruneSnapshots,
  readJsonBodyWithLimit,
  restoreFromJsonBackup,
  verifySnapshotFile,
} from "./backup";
import { listPurchases, listSubscriptions } from "./queries";

let tempDir: string;

function resetDbSingleton() {
  globalThis.__financeSqlite?.close();
  delete globalThis.__financeDb;
  delete globalThis.__financeSqlite;
  delete globalThis.__financeDbPath;
  delete globalThis.__financeDbInitialized;
  delete globalThis.__financeBackupLock;
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(tmpdir(), "finance-backup-test-"));
  vi.stubEnv("FINANCE_DB_PATH", path.join(tempDir, "finance.db"));
  resetDbSingleton();
});

afterEach(() => {
  resetDbSingleton();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("SQLite snapshot creation, verification, and rotation", () => {
  it("creates a verified snapshot in backups/ with PRAGMA integrity_check and row count checks", async () => {
    const db = getDb();
    const [cat] = db.select().from(categories).all();
    const now = new Date().toISOString();
    db.insert(purchases)
      .values({
        name: "测试咖啡",
        amountCents: 3200,
        originalAmountCents: 3200,
        currency: "CNY",
        provider: "瑞幸",
        paymentMethod: "微信",
        categoryId: cat.id,
        purchaseDate: "2026-12-20",
        channel: "线下",
        note: "",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const result = await createSnapshot();
    expect(result.snapshot.filename).toMatch(/^finance-backup-\d{8}-\d{6}-\d{3}\.db$/);
    expect(result.snapshot.path.startsWith(getBackupsDir())).toBe(true);
    expect(fs.existsSync(result.snapshot.path)).toBe(true);
    expect(result.verification.ok).toBe(true);
    expect(result.verification.integrityOk).toBe(true);
    expect(result.verification.rowCountsMatch).toBe(true);
    expect(result.verification.counts).toEqual({
      categories: 10,
      purchases: 1,
      subscriptions: 0,
    });

    const listed = listSnapshots();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      filename: result.snapshot.filename,
      verified: true,
      status: "valid",
      integrityOk: true,
      counts: { categories: 10, purchases: 1, subscriptions: 0 },
    });
  });

  it("detects row count mismatch and corrupted SQLite snapshot files", async () => {
    const db = getDb();
    const [cat] = db.select().from(categories).all();
    const result = await createSnapshot();

    // Row count mismatch check against modified expected counts
    const mismatch = verifySnapshotFile(result.snapshot.path, {
      categories: 10,
      purchases: 99,
      subscriptions: 0,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.integrityOk).toBe(true);
    expect(mismatch.rowCountsMatch).toBe(false);

    // Corrupt a snapshot file on disk
    const corruptPath = path.join(getBackupsDir(), "finance-backup-20261221-000000-000.db");
    fs.writeFileSync(corruptPath, "not-a-valid-sqlite-database");
    const corruptCheck = verifySnapshotFile(corruptPath);
    expect(corruptCheck.ok).toBe(false);
    expect(corruptCheck.integrityOk).toBe(false);

    // Also test a valid SQLite DB missing application tables
    const emptySqlitePath = path.join(getBackupsDir(), "finance-backup-20261221-000001-000.db");
    const otherDb = new Database(emptySqlitePath);
    otherDb.exec("CREATE TABLE dummy (id INTEGER PRIMARY KEY);");
    otherDb.close();
    const missingTablesCheck = verifySnapshotFile(emptySqlitePath);
    expect(missingTablesCheck.ok).toBe(false);
    expect(missingTablesCheck.integrityOk).toBe(true);
    expect(missingTablesCheck.counts).toBeNull();

    // listSnapshots marks corrupted files cleanly instead of throwing
    const list = listSnapshots();
    const statuses = new Map(list.map((s) => [s.filename, s.status]));
    expect(statuses.get(result.snapshot.filename)).toBe("valid");
    expect(statuses.get("finance-backup-20261221-000000-000.db")).toBe("corrupt");
    expect(statuses.get("finance-backup-20261221-000001-000.db")).toBe("corrupt");
    expect(cat.id).toBeGreaterThan(0);
  });

  it("rotates snapshots according to BACKUP_KEEP and falls back to 14 on invalid values", async () => {
    expect(getBackupKeepCount(undefined)).toBe(14);
    expect(getBackupKeepCount("0")).toBe(14);
    expect(getBackupKeepCount("-3")).toBe(14);
    expect(getBackupKeepCount("abc")).toBe(14);
    expect(getBackupKeepCount("5")).toBe(5);

    vi.stubEnv("BACKUP_KEEP", "3");
    getDb();

    const createdNames: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const t = new Date(2026, 11, 20, 10, i, 0);
      const res = await createSnapshot({ now: t });
      createdNames.push(res.snapshot.filename);
    }

    const remaining = listSnapshots().map((s) => s.filename);
    expect(remaining).toHaveLength(3);
    expect(remaining).toEqual([createdNames[4], createdNames[3], createdNames[2]]);

    // Prune directly to 2
    const deleted = pruneSnapshots(2);
    expect(deleted).toEqual([createdNames[2]]);
    expect(listSnapshots().map((s) => s.filename)).toEqual([createdNames[4], createdNames[3]]);

    // Default retention keeps 14 snapshots
    vi.unstubAllEnvs();
    vi.stubEnv("FINANCE_DB_PATH", path.join(tempDir, "finance.db"));
    for (let i = 0; i < 14; i += 1) {
      await createSnapshot({ now: new Date(2026, 11, 21, 10, i, 0) });
    }
    expect(listSnapshots()).toHaveLength(14);
  });
});

describe("Auto-backup 24h catch-up and environment guards", () => {
  it("runs catch-up snapshot when missing or older than 24h, skips when fresh, and respects BACKUP_ENABLED=false", async () => {
    getDb();
    const t0 = new Date(2026, 11, 20, 8, 0, 0);

    // 1. No snapshots exist -> creates initial catch-up snapshot
    const first = await ensureDailySnapshot({ now: t0, keep: 14 });
    expect(first.ran).toBe(true);
    expect(first.reason).toBe("missing");
    expect(listSnapshots()).toHaveLength(1);

    // 2. 12 hours later -> fresh, skips
    const t12h = new Date(t0.getTime() + 12 * 60 * 60 * 1000);
    const second = await ensureDailySnapshot({ now: t12h, keep: 14 });
    expect(second.ran).toBe(false);
    expect(second.reason).toBe("fresh");
    expect(listSnapshots()).toHaveLength(1);

    // 3. 24 hours + 1 minute later -> expired, creates new snapshot
    const t24h = new Date(t0.getTime() + AUTO_BACKUP_INTERVAL_MS + 60_000);
    const third = await ensureDailySnapshot({ now: t24h, keep: 14 });
    expect(third.ran).toBe(true);
    expect(third.reason).toBe("expired");
    expect(listSnapshots()).toHaveLength(2);

    // 4. BACKUP_ENABLED=false disables auto-backup
    vi.stubEnv("BACKUP_ENABLED", "false");
    const t48h = new Date(t0.getTime() + 2 * AUTO_BACKUP_INTERVAL_MS + 120_000);
    const disabled = await ensureDailySnapshot({ now: t48h, keep: 14 });
    expect(disabled.ran).toBe(false);
    expect(disabled.reason).toBe("disabled");
    expect(listSnapshots()).toHaveLength(2);
  });

  it("does not trigger auto-backup in test environment or next build phase", async () => {
    const beforeFiles = fs.existsSync(getBackupsDir()) ? fs.readdirSync(getBackupsDir()) : [];
    await registerInstrumentation();
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await registerInstrumentation();
    const afterFiles = fs.existsSync(getBackupsDir()) ? fs.readdirSync(getBackupsDir()) : [];
    expect(afterFiles).toEqual(beforeFiles);
  });
});

describe("JSON export, preview, transactional restore, and API validation", () => {
  it("preserves amounts, currencies, payment fields, and category mapping on export/import round-trip", async () => {
    const db = getDb();
    const now = "2026-12-22T08:00:00.000Z";

    // Create a custom category and delete an unused preset to create non-contiguous IDs
    const customCat = db
      .insert(categories)
      .values({
        name: "宠物医疗",
        color: "#ef4444",
        isPreset: false,
        sortOrder: 50,
        createdAt: now,
      })
      .returning()
      .get();

    const allCats = db.select().from(categories).all();
    const aiCat = allCats.find((c) => c.name === "AI 服务")!;
    const entCat = allCats.find((c) => c.name === "娱乐")!;
    const transportCat = allCats.find((c) => c.name === "交通")!;

    db.delete(categories).where(
      // Remove an unused category to verify non-sequential IDs round-trip cleanly
      (await import("drizzle-orm")).eq(categories.id, transportCat.id),
    ).run();

    db.insert(purchases)
      .values([
        {
          name: "OpenAI API 充值",
          provider: "OpenAI",
          paymentMethod: "信用卡",
          currency: "USD",
          originalAmountCents: 2050,
          amountCents: 14800,
          categoryId: aiCat.id,
          purchaseDate: "2026-12-10",
          channel: "官网/App",
          note: "美元外币测试",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "宠物医院体检",
          provider: "瑞鹏宠物",
          paymentMethod: "支付宝",
          currency: "CNY",
          originalAmountCents: 45000,
          amountCents: 45000,
          categoryId: customCat.id,
          purchaseDate: "2026-12-15",
          channel: "线下",
          note: "年度体检",
          createdAt: now,
          updatedAt: now,
        },
        {
          name: "Nintendo eShop 游戏",
          provider: "Nintendo",
          paymentMethod: "PayPal",
          currency: "JPY",
          originalAmountCents: 680000,
          amountCents: 32600,
          categoryId: entCat.id,
          purchaseDate: "2026-12-18",
          channel: "官网/App",
          note: "日元整数测试",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    db.insert(subscriptions)
      .values([
        {
          name: "Claude Pro",
          provider: "Anthropic",
          paymentMethod: "信用卡",
          currency: "USD",
          originalAmountCents: 2000,
          amountCents: 14500,
          autoRenew: false,
          trialEndDate: "2026-12-25",
          billingCycle: "monthly",
          startDate: "2026-12-01",
          nextBillingDate: "2027-01-01",
          status: "active",
          categoryId: aiCat.id,
          note: "试用后不自动续费",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Export via HTTP route
    const exportRes = await exportJsonApi();
    expect(exportRes.status).toBe(200);
    const exportedJson = await exportRes.json();
    expect(exportedJson.schemaVersion).toBe(JSON_BACKUP_SCHEMA_VERSION);
    expect(exportedJson.data.categories).toHaveLength(10); // 10 presets - 1 deleted + 1 custom
    expect(exportedJson.data.purchases).toHaveLength(3);
    expect(exportedJson.data.subscriptions).toHaveLength(1);

    // Mutate current database to completely different data
    db.delete(subscriptions).run();
    db.delete(purchases).run();
    db.delete(categories).run();
    const tempCat = db
      .insert(categories)
      .values({
        name: "临时旧分类",
        color: "#000000",
        isPreset: false,
        sortOrder: 1,
        createdAt: now,
      })
      .returning()
      .get();
    db.insert(purchases)
      .values({
        name: "即将被替换的记录",
        amountCents: 999,
        originalAmountCents: 999,
        currency: "CNY",
        provider: "",
        paymentMethod: "",
        categoryId: tempCat.id,
        purchaseDate: "2026-12-22",
        channel: "",
        note: "",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Preview via API
    const previewRes = await previewRestoreApi(
      new Request("http://localhost/api/backups/restore/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup: exportedJson }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewData = await previewRes.json();
    expect(previewData).toMatchObject({
      valid: true,
      schemaVersion: 1,
      willImport: { categories: 10, purchases: 3, subscriptions: 1 },
      currentCounts: { categories: 1, purchases: 1, subscriptions: 0 },
    });

    // Restore via API with explicit confirm: true
    const restoreRes = await restoreBackupApi(
      new Request("http://localhost/api/backups/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, backup: exportedJson }),
      }),
    );
    expect(restoreRes.status).toBe(200);
    const restoreBody = await restoreRes.json();
    expect(restoreBody.ok).toBe(true);
    expect(restoreBody.imported).toEqual({ categories: 10, purchases: 3, subscriptions: 1 });
    expect(restoreBody.replaced).toEqual({ categories: 1, purchases: 1, subscriptions: 0 });
    expect(restoreBody.preRestoreSnapshot.verified).toBe(true);

    // Pre-restore snapshot should contain the pre-restore "临时旧分类" & "即将被替换的记录"
    const preSnapDb = new Database(
      path.join(getBackupsDir(), restoreBody.preRestoreSnapshot.filename),
      { readonly: true },
    );
    const preRows = preSnapDb.prepare("SELECT name FROM purchases").all() as Array<{ name: string }>;
    preSnapDb.close();
    expect(preRows).toEqual([{ name: "即将被替换的记录" }]);

    // Verify restored live DB round-trip consistency
    const restoredPurchases = listPurchases();
    expect(restoredPurchases).toHaveLength(3);
    expect(restoredPurchases.find((p) => p.name === "OpenAI API 充值")).toMatchObject({
      currency: "USD",
      originalAmountCents: 2050,
      amountCents: 14800,
      provider: "OpenAI",
      paymentMethod: "信用卡",
      categoryName: "AI 服务",
    });
    expect(restoredPurchases.find((p) => p.name === "宠物医院体检")).toMatchObject({
      currency: "CNY",
      originalAmountCents: 45000,
      amountCents: 45000,
      categoryName: "宠物医疗",
      categoryColor: "#ef4444",
    });
    expect(restoredPurchases.find((p) => p.name === "Nintendo eShop 游戏")).toMatchObject({
      currency: "JPY",
      originalAmountCents: 680000,
      amountCents: 32600,
      categoryName: "娱乐",
    });

    const restoredSubs = listSubscriptions("2026-12-22").items;
    expect(restoredSubs).toHaveLength(1);
    expect(restoredSubs[0]).toMatchObject({
      name: "Claude Pro",
      currency: "USD",
      originalAmountCents: 2000,
      amountCents: 14500,
      autoRenew: false,
      trialEndDate: "2026-12-25",
      categoryName: "AI 服务",
    });

    const reExported = exportJsonBackup();
    expect(reExported.data).toEqual(exportedJson.data);
  });

  it("remaps category IDs when restoring JSON with arbitrary category IDs into an existing DB", async () => {
    const db = getDb();
    // Advance sqlite_sequence in live DB
    const now = "2026-12-22T08:00:00.000Z";
    const syntheticBackup = {
      schemaVersion: 1,
      app: "finance-tracker",
      exportedAt: now,
      data: {
        categories: [
          { id: 201, name: "生活", color: "#0ea5e9", isPreset: false, sortOrder: 1, createdAt: now },
          { id: 202, name: "其他", color: "#64748b", isPreset: true, sortOrder: 99, createdAt: now },
        ],
        purchases: [
          {
            id: 500,
            name: "测试洗发水",
            provider: "",
            paymentMethod: "微信",
            currency: "CNY",
            originalAmountCents: 4500,
            amountCents: 4500,
            categoryId: 201,
            categoryName: "生活",
            purchaseDate: "2026-12-20",
            channel: "京东",
            note: "",
            createdAt: now,
            updatedAt: now,
          },
        ],
        subscriptions: [],
      },
    };

    const res = await restoreFromJsonBackup(syntheticBackup, { confirm: true });
    expect(res.imported).toEqual({ categories: 2, purchases: 1, subscriptions: 0 });

    const purchasesList = listPurchases();
    expect(purchasesList).toHaveLength(1);
    expect(purchasesList[0]).toMatchObject({
      name: "测试洗发水",
      categoryId: 201,
      categoryName: "生活",
    });
    expect(db.select().from(categories).all()).toHaveLength(2);
  });

  it("rolls back the entire restore transaction if a mid-transaction SQLite error occurs", async () => {
    const db = getDb();
    const sqlite = getSqlite();
    const now = "2026-12-22T09:00:00.000Z";
    const [cat] = db.select().from(categories).all();

    db.insert(purchases)
      .values({
        name: "原有记录不能丢失",
        amountCents: 1234,
        originalAmountCents: 1234,
        currency: "CNY",
        provider: "",
        paymentMethod: "",
        categoryId: cat.id,
        purchaseDate: "2026-12-22",
        channel: "",
        note: "",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const replacementBackup = {
      schemaVersion: 1,
      app: "finance-tracker",
      exportedAt: now,
      data: {
        categories: [
          { id: 1, name: "新分类", color: "#64748b", isPreset: false, sortOrder: 1, createdAt: now },
        ],
        purchases: [
          {
            id: 1,
            name: "触发回滚的记录",
            provider: "",
            paymentMethod: "",
            currency: "CNY",
            originalAmountCents: 500,
            amountCents: 500,
            categoryId: 1,
            categoryName: "新分类",
            purchaseDate: "2026-12-22",
            channel: "",
            note: "",
            createdAt: now,
            updatedAt: now,
          },
        ],
        subscriptions: [],
      },
    };

    sqlite.exec(`
      CREATE TRIGGER fail_restore_purchase
      BEFORE INSERT ON purchases
      WHEN NEW.name = '触发回滚的记录'
      BEGIN
        SELECT RAISE(ABORT, 'simulated mid-transaction failure');
      END;
    `);

    await expect(restoreFromJsonBackup(replacementBackup, { confirm: true })).rejects.toThrow(
      /simulated mid-transaction failure/,
    );

    sqlite.exec("DROP TRIGGER IF EXISTS fail_restore_purchase;");

    // Original categories & purchase must remain completely untouched
    expect(db.select().from(categories).all()).toHaveLength(10);
    const remainingPurchases = db.select().from(purchases).all();
    expect(remainingPurchases).toHaveLength(1);
    expect(remainingPurchases[0].name).toBe("原有记录不能丢失");
  });

  it("rejects schema version mismatches, invalid records, missing confirmation, and oversized payloads", async () => {
    const db = getDb();
    const validExport = exportJsonBackup();

    // 1. Version mismatch in preview and restore
    for (const badVersion of [0, 2, "1", null, undefined]) {
      const badPayload = { ...validExport, schemaVersion: badVersion };
      const previewRes = await previewRestoreApi(
        new Request("http://localhost/api/backups/restore/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ backup: badPayload }),
        }),
      );
      expect(previewRes.status).toBe(400);

      const restoreRes = await restoreBackupApi(
        new Request("http://localhost/api/backups/restore", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true, backup: badPayload }),
        }),
      );
      expect(restoreRes.status).toBe(400);
    }
    // Version mismatch must not create spurious pre-restore snapshots
    expect(listSnapshots()).toHaveLength(0);

    // 2. Missing or non-true confirm parameter
    for (const badConfirm of [undefined, false, "true", 1, null]) {
      const res = await restoreBackupApi(
        new Request("http://localhost/api/backups/restore", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: badConfirm, backup: validExport }),
        }),
      );
      expect(res.status).toBe(400);
    }
    expect(listSnapshots()).toHaveLength(0);

    // 3. Inconsistent categoryName / missing categoryId
    const badCatRef = structuredClone(validExport);
    badCatRef.data.purchases.push({
      id: 1,
      name: "错误分类记录",
      provider: "",
      paymentMethod: "",
      currency: "CNY",
      originalAmountCents: 100,
      amountCents: 100,
      categoryId: 99999,
      categoryName: "不存在",
      purchaseDate: "2026-12-22",
      channel: "",
      note: "",
      createdAt: "2026-12-22T00:00:00.000Z",
      updatedAt: "2026-12-22T00:00:00.000Z",
    });
    await expect(restoreFromJsonBackup(badCatRef, { confirm: true })).rejects.toThrow();
    expect(db.select().from(purchases).all()).toHaveLength(0);

    // 4. Request body size limit (both streamed without Content-Length and via Content-Length)
    const tinyLimitRes = await readJsonBodyWithLimit(
      new Request("http://localhost/test", {
        method: "POST",
        body: JSON.stringify({ padding: "a".repeat(200) }),
      }),
      100,
    );
    expect(tinyLimitRes).toMatchObject({ ok: false, status: 413 });

    const headerLimitRes = await restoreBackupApi(
      new Request("http://localhost/api/backups/restore", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(MAX_RESTORE_BODY_BYTES + 1),
        },
        body: "{}",
      }),
    );
    expect(headerLimitRes.status).toBe(413);

    // 5. POST /api/backups rejects oversized body (> 16KB) and malformed JSON
    const oversizedBackupTrigger = await createBackupApi(
      new Request("http://localhost/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(20 * 1024) }),
      }),
    );
    expect(oversizedBackupTrigger.status).toBe(413);

    const invalidBackupTrigger = await createBackupApi(
      new Request("http://localhost/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json",
      }),
    );
    expect(invalidBackupTrigger.status).toBe(400);
  });

  it("validates snapshot filenames on download API and serves valid SQLite bytes", async () => {
    getDb();
    const createRes = await createBackupApi(
      new Request("http://localhost/api/backups", { method: "POST" }),
    );
    expect(createRes.status).toBe(201);
    const { snapshot } = await createRes.json();

    const listRes = await listBackupsApi();
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.snapshots).toHaveLength(1);
    expect(listData.snapshots[0].filename).toBe(snapshot.filename);

    // Path traversal & invalid filenames -> 400
    for (const badName of ["../finance.db", ".tmp-hack.db", "notes.txt", "a/b.db"]) {
      const badRes = await downloadBackupApi(
        new Request(`http://localhost/api/backups/${encodeURIComponent(badName)}`),
        { params: Promise.resolve({ filename: badName }) },
      );
      expect(badRes.status).toBe(400);
    }

    // Missing file -> 404
    const missingRes = await downloadBackupApi(
      new Request("http://localhost/api/backups/finance-backup-19990101-000000-000.db"),
      { params: Promise.resolve({ filename: "finance-backup-19990101-000000-000.db" }) },
    );
    expect(missingRes.status).toBe(404);

    // Valid snapshot download -> exact file bytes & integrity OK
    const downloadRes = await downloadBackupApi(
      new Request(`http://localhost/api/backups/${snapshot.filename}`),
      { params: Promise.resolve({ filename: snapshot.filename }) },
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("Content-Disposition")).toContain(snapshot.filename);
    const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer());
    const diskBuf = fs.readFileSync(path.join(getBackupsDir(), snapshot.filename));
    expect(downloadedBuf.equals(diskBuf)).toBe(true);
    expect(getSqlite().open).toBe(true);
  });
});
