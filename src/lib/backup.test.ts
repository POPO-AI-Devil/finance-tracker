import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listBackupsApi, POST as createBackupApi } from "@/app/api/backups/route";
import { GET as downloadBackupApi } from "@/app/api/backups/[filename]/route";
import { POST as previewRestoreApi } from "@/app/api/backups/restore/preview/route";
import { POST as restoreBackupApi } from "@/app/api/backups/restore/route";
import { GET as exportJsonApi } from "@/app/api/export/json/route";
import { NotifySettingsSection } from "@/components/NotifySettingsSection";
import { formatDisplayPath, getDb, getDisplayDbPath, getSqlite } from "@/db";
import { budgets, categories, charges, notificationLog, purchases, settings, subscriptions } from "@/db/schema";
import { register as registerInstrumentation } from "@/instrumentation";
import { validateJsonFileMeta, validateJsonHeaderBytes } from "@/lib/file-validation";
import { budgetKeyFor } from "./budgets";
import { getPublicNotifySettings, updateNotifySettings } from "./notify/settings";
import {
  AUTO_BACKUP_INTERVAL_MS,
  BACKUP_LOCK_FILENAME,
  BACKUP_TABLE_LIMITS,
  BackupLockBusyError,
  createSnapshot,
  DEFAULT_BACKUP_JSON_MAX_MB,
  ensureDailySnapshot,
  exportJsonBackup,
  getBackupKeepCount,
  getBackupsDir,
  getDisplayBackupsDir,
  getJsonMaxBytes,
  JSON_BACKUP_SCHEMA_VERSION,
  listSnapshots,
  MAX_BACKUP_JSON_MAX_MB,
  MAX_RESTORE_BODY_BYTES,
  pruneSnapshots,
  readJsonBodyWithLimit,
  restoreFromJsonBackup,
  restoreValidatedJsonBackup,
  validateJsonBackup,
  verifySnapshotFile,
  withBackupLock,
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

  it("never deletes, lists, or serves non-managed .db files in backups/ during rotation", async () => {
    vi.stubEnv("BACKUP_KEEP", "2");
    getDb();
    const backupsDir = getBackupsDir();
    fs.mkdirSync(backupsDir, { recursive: true });

    const manualDbPath = path.join(backupsDir, "manual-note.db");
    const customPrefixDbPath = path.join(backupsDir, "finance-backup-manual.db");
    const manualDb = new Database(manualDbPath);
    manualDb.exec("CREATE TABLE note (id INTEGER PRIMARY KEY, body TEXT);");
    manualDb.close();
    fs.writeFileSync(customPrefixDbPath, "custom-content");

    // Backdate mtime so naive rotation would have deleted them first
    const oldTime = new Date(2020, 0, 1, 0, 0, 0);
    fs.utimesSync(manualDbPath, oldTime, oldTime);
    fs.utimesSync(customPrefixDbPath, oldTime, oldTime);

    const createdNames: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await createSnapshot({ now: new Date(2026, 11, 22, 9, i, 0) });
      createdNames.push(res.snapshot.filename);
    }

    // Only 2 newest managed snapshots remain; unrelated .db files and .lock.sqlite stay untouched
    expect(listSnapshots().map((s) => s.filename)).toEqual([createdNames[3], createdNames[2]]);
    expect(fs.existsSync(manualDbPath)).toBe(true);
    expect(fs.existsSync(customPrefixDbPath)).toBe(true);
    expect(fs.existsSync(path.join(backupsDir, BACKUP_LOCK_FILENAME))).toBe(true);

    // Download endpoint rejects non-managed filenames and lock database
    for (const badName of [
      "manual-note.db",
      "finance-backup-manual.db",
      "finance-backup-20261301-120000-000.db",
      BACKUP_LOCK_FILENAME,
    ]) {
      const res = await downloadBackupApi(
        new Request(`http://localhost/api/backups/${badName}`),
        { params: Promise.resolve({ filename: badName }) },
      );
      expect(res.status).toBe(400);
    }
  });

  it("serializes concurrent processes via SQLite BEGIN EXCLUSIVE lock, returns 409 on timeout, and releases immediately on SIGKILL", async () => {
    getDb();
    const backupsDir = getBackupsDir();
    fs.mkdirSync(backupsDir, { recursive: true });
    const lockPath = path.join(backupsDir, BACKUP_LOCK_FILENAME);

    const spawnHolder = (holdMs?: number): Promise<{ child: ChildProcess; exited: Promise<void> }> =>
      new Promise((resolve, reject) => {
        const script = holdMs !== undefined
          ? `
            const Database = require("better-sqlite3");
            const db = new Database(process.argv[1], { timeout: 5000 });
            db.exec("BEGIN EXCLUSIVE");
            process.stdout.write("LOCKED\\n");
            setTimeout(() => {
              db.exec("COMMIT");
              db.close();
              process.exit(0);
            }, Number(process.argv[2]));
          `
          : `
            const Database = require("better-sqlite3");
            const db = new Database(process.argv[1], { timeout: 5000 });
            db.exec("BEGIN EXCLUSIVE");
            process.stdout.write("LOCKED\\n");
            setInterval(() => {}, 1000);
          `;
        const args = holdMs !== undefined ? ["-e", script, lockPath, String(holdMs)] : ["-e", script, lockPath];
        const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
        let stderr = "";
        let settled = false;
        const exited = new Promise<void>((res) => {
          child.once("exit", () => res());
        });
        child.stderr.on("data", (d) => {
          stderr += String(d);
        });
        child.stdout.on("data", (d) => {
          if (!settled && String(d).includes("LOCKED")) {
            settled = true;
            resolve({ child, exited });
          }
        });
        child.once("exit", (code) => {
          if (!settled) {
            settled = true;
            reject(new Error(`holder exited prematurely (${code}): ${stderr}`));
          }
        });
      });

    // 1. Second process waits for holder to commit and then acquires the lock
    const holder1 = await spawnHolder(180);
    try {
      const waitedStart = Date.now();
      const result = await withBackupLock(async () => "acquired-after-commit", {
        backupsDir,
        timeoutMs: 2000,
      });
      expect(result).toBe("acquired-after-commit");
      expect(Date.now() - waitedStart).toBeGreaterThanOrEqual(120);
      await holder1.exited;
    } finally {
      if (holder1.child.exitCode === null && holder1.child.signalCode === null) {
        holder1.child.kill("SIGKILL");
        await holder1.exited;
      }
    }

    // 2. While holder stays active:
    //    - Event loop stays unblocked (a 10ms timer and query execute promptly during backoff wait)
    //    - Waiter times out with BackupLockBusyError and APIs return 409
    //    - Killing holder with SIGKILL immediately releases the lock
    const holder2 = await spawnHolder();
    try {
      let lockSettled = false;
      const waitingLock = withBackupLock(async () => "unreachable", {
        backupsDir,
        timeoutMs: 350,
        initialBackoffMs: 50,
        maxBackoffMs: 200,
      }).finally(() => {
        lockSettled = true;
      });

      const timerStart = Date.now();
      let settledBeforeTimer = true;
      const timerElapsedMs = await new Promise<number>((resolve) => {
        setTimeout(() => {
          settledBeforeTimer = lockSettled;
          const rows = listPurchases();
          expect(Array.isArray(rows)).toBe(true);
          resolve(Date.now() - timerStart);
        }, 10);
      });

      expect(settledBeforeTimer).toBe(false);
      expect(timerElapsedMs).toBeLessThan(120);
      await expect(waitingLock).rejects.toBeInstanceOf(BackupLockBusyError);

      vi.stubEnv("BACKUP_LOCK_TIMEOUT_MS", "60");
      const validExport = exportJsonBackup();

      const backupBusyRes = await createBackupApi(
        new Request("http://127.0.0.1:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "http://127.0.0.1:3000",
            "Content-Type": "application/json",
          },
          body: "{}",
        }),
      );
      expect(backupBusyRes.status).toBe(409);
      expect((await backupBusyRes.json()).error).toContain("另一个备份或恢复操作正在进行");

      const restoreBusyRes = await restoreBackupApi(
        new Request("http://127.0.0.1:3000/api/backups/restore", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "http://127.0.0.1:3000",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ confirm: true, backup: validExport }),
        }),
      );
      expect(restoreBusyRes.status).toBe(409);
      expect((await restoreBusyRes.json()).error).toContain("另一个备份或恢复操作正在进行");

      // Kill holder abruptly with SIGKILL -> OS immediately releases SQLite exclusive lock
      holder2.child.kill("SIGKILL");
      await holder2.exited;

      const immediateAfterKill = await withBackupLock(async () => "immediate-after-sigkill", {
        backupsDir,
        timeoutMs: 100,
      });
      expect(immediateAfterKill).toBe("immediate-after-sigkill");
    } finally {
      if (holder2.child.exitCode === null && holder2.child.signalCode === null) {
        holder2.child.kill("SIGKILL");
        await holder2.exited;
      }
    }

    // 3. Error inside withBackupLock rolls back and closes cleanly so next lock succeeds
    await expect(
      withBackupLock(
        async () => {
          throw new Error("boom");
        },
        { backupsDir, timeoutMs: 200 },
      ),
    ).rejects.toThrow("boom");

    const afterRollback = await withBackupLock(async () => "after-rollback", {
      backupsDir,
      timeoutMs: 100,
    });
    expect(afterRollback).toBe("after-rollback");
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
      schemaVersion: 2,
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
          { id: 2, name: "其他", color: "#64748b", isPreset: true, sortOrder: 99, createdAt: now },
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
    for (const badVersion of [0, 3, "1", null, undefined]) {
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

  it("rejects empty categories or missing fallback category '其他' in JSON backup", async () => {
    const db = getDb();
    const now = "2026-12-22T08:00:00.000Z";

    const emptyCats = {
      schemaVersion: 1,
      app: "finance-tracker",
      exportedAt: now,
      data: { categories: [], purchases: [], subscriptions: [] },
    };
    expect(validateJsonBackup(emptyCats).ok).toBe(false);

    const missingFallback = {
      schemaVersion: 1,
      app: "finance-tracker",
      exportedAt: now,
      data: {
        categories: [
          { id: 1, name: "餐饮", color: "#f97316", isPreset: true, sortOrder: 1, createdAt: now },
        ],
        purchases: [],
        subscriptions: [],
      },
    };
    expect(validateJsonBackup(missingFallback).ok).toBe(false);

    const restoreRes = await restoreBackupApi(
      new Request("http://localhost/api/backups/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, backup: emptyCats }),
      }),
    );
    expect(restoreRes.status).toBe(400);
    expect(db.select().from(categories).all()).toHaveLength(10);
    expect(listSnapshots()).toHaveLength(0);
  });

  it("blocks cross-site and non-JSON write requests on all backup API endpoints", async () => {
    getDb();
    const validExport = exportJsonBackup();

    // Cross-site POST /api/backups with text/plain or empty body must be blocked
    const crossBackup = await createBackupApi(
      new Request("http://127.0.0.1:3000/api/backups", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "text/plain",
        },
        body: "",
      }),
    );
    expect(crossBackup.status).toBe(403);

    const emptyCtBackup = await createBackupApi(
      new Request("http://127.0.0.1:3000/api/backups", {
        method: "POST",
        headers: { Host: "127.0.0.1:3000" },
      }),
    );
    expect(emptyCtBackup.status).toBe(415);

    // Cross-site POST /api/backups/restore/preview
    const crossPreview = await previewRestoreApi(
      new Request("http://127.0.0.1:3000/api/backups/restore/preview", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "https://evil.example",
          "Content-Type": "text/plain",
        },
        body: JSON.stringify({ backup: validExport }),
      }),
    );
    expect(crossPreview.status).toBe(403);

    // Non-JSON POST /api/backups/restore with text/plain even from same-origin
    const textRestore = await restoreBackupApi(
      new Request("http://127.0.0.1:3000/api/backups/restore", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "http://127.0.0.1:3000",
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "text/plain",
        },
        body: JSON.stringify({ confirm: true, backup: validExport }),
      }),
    );
    expect(textRestore.status).toBe(415);

    // Cross-site POST /api/backups/restore
    const crossRestore = await restoreBackupApi(
      new Request("http://127.0.0.1:3000/api/backups/restore", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirm: true, backup: validExport }),
      }),
    );
    expect(crossRestore.status).toBe(403);
    expect(listSnapshots()).toHaveLength(0);
  });

  it("validates snapshot filenames on download API and serves valid SQLite bytes", async () => {
    getDb();
    const createRes = await createBackupApi(
      new Request("http://localhost/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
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

it("guards snapshot restore, preserves a pre-restore copy and rolls back invalid schemas", async () => {
  const { POST } = await import("@/app/api/backups/[filename]/restore/route");
  const { snapshot } = await createSnapshot();
  function restore(confirm: boolean, site = "same-origin") {
    return POST(new Request("http://localhost", { method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site },
      body: JSON.stringify({ confirm }) }), { params: Promise.resolve({ filename: snapshot.filename }) });
  }
  const db = getDb();
  db.insert(categories).values({ name: "After", createdAt: new Date().toISOString() }).run();
  expect((await restore(false)).status).toBe(400);
  expect((await restore(true, "cross-site")).status).toBe(403);
  const missing = await POST(
    new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
      body: JSON.stringify({ confirm: true }),
    }),
    { params: Promise.resolve({ filename: "finance-backup-19990101-000000-000.db" }) },
  );
  expect(missing.status).toBe(404);
  const response = await restore(true);
  const result = await response.json();
  expect(result.preRestoreSnapshot.counts.categories).toBe(11);
  expect(db.select().from(categories).all()).toHaveLength(10);

  const damaged = new Database(snapshot.path);
  damaged.exec("DROP TABLE subscription_charges");
  damaged.close();
  db.insert(categories).values({ name: "Retained", createdAt: new Date().toISOString() }).run();
  expect((await (await restore(true)).json()).error).toContain("已回滚");
  expect(db.select().from(categories).all().at(-1)?.name).toBe("Retained");
  expect(exportJsonBackup().data.charges).toEqual([]);
});

it("honors configured JSON limits in export, preview and restore", async () => {
  vi.stubEnv("BACKUP_JSON_MAX_MB", "0.0009765625");
  expect((await exportJsonApi()).headers.get("X-Backup-Exceeds-Limit")).toBe("true");
  for (const handler of [previewRestoreApi, restoreBackupApi]) {
    const response = await handler(new Request("http://localhost", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "x".repeat(1025),
    }));
    expect(response.status).toBe(413);
  }
});

it("exports non-sensitive settings in JSON v2, excludes credentials and notification_log, and prompts re-entry on restore", async () => {
  const db = getDb();
  expect(updateNotifySettings({
    rules: { leadDays: "7,3,1", trialEnabled: false, sendTime: "08:30" },
    ntfy: { enabled: true, serverUrl: "https://ntfy.example.org", topic: "my-topic", token: "ntfy-secret" },
    telegram: { enabled: true, botToken: "123:tg-secret", chatId: "-1001" },
    email: {
      enabled: true,
      host: "smtp.example.org",
      port: 465,
      user: "mailer",
      password: "mail-secret",
      from: "from@example.org",
      to: "to@example.org",
    },
  }).ok).toBe(true);

  db.insert(notificationLog).values({
    subscriptionId: null,
    subscriptionName: "历史测试",
    eventType: "test",
    dueDate: "2026-12-22",
    leadDays: 0,
    channel: "ntfy",
    status: "sent",
    errorMessage: "",
    sentAt: "2026-12-22T01:00:00.000Z",
  }).run();

  const exportRes = await exportJsonApi();
  expect(exportRes.status).toBe(200);
  const exportedText = await exportRes.text();
  const exportedJson = JSON.parse(exportedText);

  expect(exportedJson.schemaVersion).toBe(2);
  expect(exportedJson.data.notificationLog).toBeUndefined();
  expect(exportedJson.data.notification_log).toBeUndefined();
  expect(exportedText).not.toContain("ntfy-secret");
  expect(exportedText).not.toContain("123:tg-secret");
  expect(exportedText).not.toContain("mail-secret");
  expect(exportedText).not.toContain("notify.ntfy.token");
  expect(exportedText).not.toContain("notify.telegram.botToken");
  expect(exportedText).not.toContain("notify.email.password");
  expect(exportedText).not.toContain("历史测试");

  const exportedKeys = exportedJson.data.settings.map((s: { key: string }) => s.key);
  expect(exportedKeys).toContain("notify.leadDays");
  expect(exportedKeys).toContain("notify.ntfy.topic");
  expect(exportedKeys).toContain("notify.telegram.chatId");
  expect(exportedKeys).toContain("notify.email.host");

  // Also ensure manually injected secret keys in an imported backup are ignored and never persisted
  const tamperedBackup = structuredClone(exportedJson);
  tamperedBackup.data.settings.push({
    key: "notify.ntfy.token",
    value: "injected-secret",
    updatedAt: "2026-12-22T01:00:00.000Z",
  });

  // Wipe settings & logs before restoring
  db.delete(settings).run();
  db.delete(notificationLog).run();

  const previewRes = await previewRestoreApi(
    new Request("http://localhost/api/backups/restore/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backup: tamperedBackup }),
    }),
  );
  expect(previewRes.status).toBe(200);
  const previewBody = await previewRes.json();
  expect(previewBody.willImport.settings).toBe(exportedJson.data.settings.length);

  const restoreRes = await restoreBackupApi(
    new Request("http://localhost/api/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, backup: tamperedBackup }),
    }),
  );
  expect(restoreRes.status).toBe(200);
  const restoreBody = await restoreRes.json();
  expect(restoreBody.importedSettingsCount).toBe(exportedJson.data.settings.length);
  expect(restoreBody.notifyCredentialChannels).toEqual(["ntfy", "telegram", "email"]);

  const restoredSettings = getPublicNotifySettings();
  expect(restoredSettings).toMatchObject({
    rules: { leadDays: [7, 3, 1], trialEnabled: false, sendTime: "08:30" },
    ntfy: {
      enabled: true,
      serverUrl: "https://ntfy.example.org",
      topic: "my-topic",
      tokenConfigured: false,
      tokenUnreadable: false,
      tokenDisplay: "未设置",
    },
    telegram: {
      enabled: true,
      botTokenConfigured: false,
      botTokenUnreadable: false,
      botTokenDisplay: "未设置",
      chatId: "-1001",
    },
    email: {
      enabled: true,
      host: "smtp.example.org",
      port: 465,
      user: "mailer",
      passwordConfigured: false,
      passwordUnreadable: false,
      passwordDisplay: "未设置",
      from: "from@example.org",
      to: "to@example.org",
    },
  });
  expect(db.select().from(notificationLog).all()).toEqual([]);

  const html = renderToStaticMarkup(
    createElement(NotifySettingsSection, {
      initialState: { settings: restoredSettings, logs: [] },
      restoredCredentialChannels: restoreBody.notifyCredentialChannels,
    }),
  );
  expect(html).toContain("请重新填写以下凭据");
  expect(html).toContain("ntfy（Token，如有）");
  expect(html).toContain("Telegram Bot（Bot Token）");
  expect(html).toContain("邮件（SMTP 密码）");
});

it("exports and restores budgets in JSON v2 round-trip, handles legacy v2 without budgets, and rejects invalid budget records", async () => {
  const db = getDb();
  const allCats = db.select().from(categories).all();
  const foodCat = allCats.find((c) => c.name === "餐饮")!;
  const aiCat = allCats.find((c) => c.name === "AI 服务")!;
  const now = "2026-12-22T09:00:00.000Z";

  db.insert(budgets)
    .values([
      {
        budgetKey: budgetKeyFor(null, null),
        categoryId: null,
        month: null,
        amountCents: 500000,
        createdAt: now,
        updatedAt: now,
      },
      {
        budgetKey: budgetKeyFor(null, "2026-12"),
        categoryId: null,
        month: "2026-12",
        amountCents: 750000,
        createdAt: now,
        updatedAt: now,
      },
      {
        budgetKey: budgetKeyFor(foodCat.id, null),
        categoryId: foodCat.id,
        month: null,
        amountCents: 150000,
        createdAt: now,
        updatedAt: now,
      },
      {
        budgetKey: budgetKeyFor(aiCat.id, "2026-12"),
        categoryId: aiCat.id,
        month: "2026-12",
        amountCents: 60000,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  const exportRes = await exportJsonApi();
  expect(exportRes.status).toBe(200);
  const exportedJson = await exportRes.json();
  expect(exportedJson.schemaVersion).toBe(2);
  expect(exportedJson.data.budgets).toHaveLength(4);
  expect(exportedJson.data.budgets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        budgetKey: "total:default",
        categoryId: null,
        categoryName: "",
        month: null,
        amountCents: 500000,
      }),
      expect.objectContaining({
        budgetKey: `category:${foodCat.id}:default`,
        categoryId: foodCat.id,
        categoryName: "餐饮",
        month: null,
        amountCents: 150000,
      }),
    ]),
  );

  // Overwrite live budgets with different row before restoring
  db.delete(budgets).run();
  db.insert(budgets)
    .values({
      budgetKey: "total:2025-01",
      categoryId: null,
      month: "2025-01",
      amountCents: 10000,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const previewRes = await previewRestoreApi(
    new Request("http://localhost/api/backups/restore/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backup: exportedJson }),
    }),
  );
  expect(previewRes.status).toBe(200);
  expect(await previewRes.json()).toMatchObject({
    valid: true,
    willImport: { budgets: 4 },
    currentCounts: { budgets: 1 },
  });

  const restoreRes = await restoreBackupApi(
    new Request("http://localhost/api/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, backup: exportedJson }),
    }),
  );
  expect(restoreRes.status).toBe(200);
  expect(await restoreRes.json()).toMatchObject({
    ok: true,
    importedBudgetsCount: 4,
  });
  expect(exportJsonBackup().data.budgets).toEqual(exportedJson.data.budgets);

  // Legacy v2 backup without `budgets` key restores cleanly and clears existing budgets
  const legacyV2WithoutBudgets = structuredClone(exportedJson);
  delete legacyV2WithoutBudgets.data.budgets;

  const legacyPreviewRes = await previewRestoreApi(
    new Request("http://localhost/api/backups/restore/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backup: legacyV2WithoutBudgets }),
    }),
  );
  expect(legacyPreviewRes.status).toBe(200);
  expect(await legacyPreviewRes.json()).toMatchObject({
    valid: true,
    willImport: { budgets: 0 },
    currentCounts: { budgets: 4 },
  });

  const legacyRestoreRes = await restoreBackupApi(
    new Request("http://localhost/api/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, backup: legacyV2WithoutBudgets }),
    }),
  );
  expect(legacyRestoreRes.status).toBe(200);
  expect(await legacyRestoreRes.json()).toMatchObject({
    ok: true,
    importedBudgetsCount: 0,
  });
  expect(db.select().from(budgets).all()).toEqual([]);

  // Invalid budgets payloads must be rejected
  const badArray = structuredClone(exportedJson);
  badArray.data.budgets = "not-an-array";
  expect(validateJsonBackup(badArray).ok).toBe(false);

  const badCategory = structuredClone(exportedJson);
  badCategory.data.budgets = [
    { categoryId: 99999, month: null, amountCents: 1000 },
  ];
  expect(validateJsonBackup(badCategory).ok).toBe(false);

  const dupBudget = structuredClone(exportedJson);
  dupBudget.data.budgets.push({ ...dupBudget.data.budgets[0], id: 999 });
  expect(validateJsonBackup(dupBudget).ok).toBe(false);
});

it("enforces JSON restore file type guards, BACKUP_JSON_MAX_MB clamping, strict schema whitelists, depth/table limits, timestamps, and NUL bans", async () => {
  // 1. Frontend JSON file meta & header guards
  expect(validateJsonFileMeta({ name: "backup.JSON", type: "application/json", size: 10 }, 1024)).toBeNull();
  expect(validateJsonFileMeta({ name: "backup.json", type: "", size: 10 }, 1024)).toBeNull();
  expect(validateJsonFileMeta({ name: "backup.json", type: "text/plain", size: 10 }, 1024)).toBeNull();
  expect(validateJsonFileMeta({ name: "backup.csv", type: "application/json", size: 10 }, 1024)).toMatch(/\.json/);
  expect(validateJsonFileMeta({ name: "backup.json", type: "application/pdf", size: 10 }, 1024)).toMatch(/MIME/);
  expect(validateJsonFileMeta({ name: "backup.json", type: "application/json", size: 0 }, 1024)).toMatch(/为空/);
  expect(validateJsonHeaderBytes(new Uint8Array([0x4d, 0x5a, 0x41, 0x42]))).toMatch(/PE/);
  expect(validateJsonHeaderBytes(new TextEncoder().encode('{"a":\x001}'))).toMatch(/NUL/);
  expect(validateJsonHeaderBytes(new TextEncoder().encode('{"schemaVersion":2}'))).toBeNull();

  // 2. BACKUP_JSON_MAX_MB clamping (default 50, max 100)
  expect(getJsonMaxBytes(undefined)).toBe(DEFAULT_BACKUP_JSON_MAX_MB * 1024 * 1024);
  expect(getJsonMaxBytes("0")).toBe(DEFAULT_BACKUP_JSON_MAX_MB * 1024 * 1024);
  expect(getJsonMaxBytes("-10")).toBe(DEFAULT_BACKUP_JSON_MAX_MB * 1024 * 1024);
  expect(getJsonMaxBytes("Infinity")).toBe(DEFAULT_BACKUP_JSON_MAX_MB * 1024 * 1024);
  expect(getJsonMaxBytes("80")).toBe(80 * 1024 * 1024);
  expect(getJsonMaxBytes("500")).toBe(MAX_BACKUP_JSON_MAX_MB * 1024 * 1024);

  // Build valid baseline v2 backup with one category, purchase, subscription, charge, setting, budget
  const db = getDb();
  const [cat] = db.select().from(categories).all();
  const now = "2026-12-22T09:00:00.000Z";
  db.insert(purchases).values({
    name: "咖啡",
    amountCents: 2000,
    originalAmountCents: 2000,
    categoryId: cat.id,
    purchaseDate: "2026-12-20",
    createdAt: now,
    updatedAt: now,
  }).run();
  const [sub] = db.insert(subscriptions).values({
    name: "Cloud",
    amountCents: 3000,
    originalAmountCents: 3000,
    categoryId: cat.id,
    billingCycle: "monthly",
    startDate: "2026-12-01",
    nextBillingDate: "2027-01-01",
    status: "active",
    createdAt: now,
    updatedAt: now,
    generatedThrough: "2026-12-22",
  }).returning().all();
  db.insert(charges).values({
    subscriptionId: sub.id,
    dueDate: "2026-12-01",
    status: "paid",
    currency: "CNY",
    originalAmountCents: 3000,
    amountCents: 3000,
    paidAt: now,
    note: "扣款备注",
    createdAt: now,
    updatedAt: now,
  }).run();
  db.insert(budgets).values({
    budgetKey: "total:default",
    categoryId: null,
    month: null,
    amountCents: 100000,
    createdAt: now,
    updatedAt: now,
  }).run();
  db.insert(settings).values({
    key: "notify.leadDays",
    value: "[3]",
    updatedAt: now,
  }).run();

  const valid = exportJsonBackup();
  expect(validateJsonBackup(valid).ok).toBe(true);

  // 3. Reject nesting depth > 16 (and verify iterative check handles deep structures)
  let deep: unknown = "leaf";
  for (let i = 0; i < 20; i += 1) {
    deep = [deep];
  }
  const deepBackup = structuredClone(valid) as unknown as Record<string, unknown>;
  deepBackup.exportedAt = deep;
  expect(validateJsonBackup(deepBackup).ok).toBe(false);

  // 4. Reject unknown keys and prototype-pollution keys across entities & API envelopes
  const withRootExtra = { ...structuredClone(valid), unexpected: true };
  expect(validateJsonBackup(withRootExtra).ok).toBe(false);

  const withDataExtra = structuredClone(valid) as unknown as { data: Record<string, unknown> };
  withDataExtra.data.notificationLog = [];
  expect(validateJsonBackup(withDataExtra).ok).toBe(false);

  const withPurchaseExtra = structuredClone(valid);
  (withPurchaseExtra.data.purchases[0] as unknown as Record<string, unknown>).extraCol = 1;
  expect(validateJsonBackup(withPurchaseExtra).ok).toBe(false);

  const withSubExtra = structuredClone(valid);
  (withSubExtra.data.subscriptions[0] as unknown as Record<string, unknown>).unknownKey = "x";
  expect(validateJsonBackup(withSubExtra).ok).toBe(false);

  const withChargeExtra = structuredClone(valid);
  (withChargeExtra.data.charges[0] as unknown as Record<string, unknown>).provider = "x";
  expect(validateJsonBackup(withChargeExtra).ok).toBe(false);

  const withSettingExtra = structuredClone(valid);
  (withSettingExtra.data.settings[0] as unknown as Record<string, unknown>).secret = "x";
  expect(validateJsonBackup(withSettingExtra).ok).toBe(false);

  const withBudgetExtra = structuredClone(valid);
  (withBudgetExtra.data.budgets[0] as unknown as Record<string, unknown>).extra = "x";
  expect(validateJsonBackup(withBudgetExtra).ok).toBe(false);

  const protoJson = JSON.stringify(valid).replace(
    '"schemaVersion":2',
    '"__proto__":{"polluted":true},"schemaVersion":2',
  );
  const protoPreviewRes = await previewRestoreApi(
    new Request("http://localhost/api/backups/restore/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: `{"backup":${protoJson}}`,
    }),
  );
  expect(protoPreviewRes.status).toBe(400);

  const outerUnknownRes = await restoreBackupApi(
    new Request("http://localhost/api/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, backup: valid, extraFlag: true }),
    }),
  );
  expect(outerUnknownRes.status).toBe(400);

  // 5. Reject oversized table arrays
  const overSettings = structuredClone(valid);
  overSettings.data.settings = Array.from(
    { length: BACKUP_TABLE_LIMITS.settings + 1 },
    (_, i) => ({ key: `k${i}`, value: "v", updatedAt: now }),
  );
  expect(validateJsonBackup(overSettings).ok).toBe(false);

  // 6. Reject charges.note > 500, bad timestamps, and NUL strings
  const longChargeNote = structuredClone(valid);
  longChargeNote.data.charges[0].note = "a".repeat(501);
  expect(validateJsonBackup(longChargeNote).ok).toBe(false);

  const badTimestamps: Array<(copy: ReturnType<typeof exportJsonBackup>) => void> = [
    (c) => { c.exportedAt = "2026-12-22 09:00:00"; },
    (c) => { c.data.categories[0].createdAt = "not-iso"; },
    (c) => { c.data.purchases[0].updatedAt = "2026-02-29T00:00:00.000Z"; },
    (c) => { c.data.subscriptions[0].createdAt = "2026-12-22T25:00:00.000Z"; },
    (c) => { c.data.charges[0].paidAt = "invalid-paid-at"; },
    (c) => { c.data.charges[0].createdAt = "x".repeat(80); },
    (c) => { c.data.settings[0].updatedAt = "bad"; },
    (c) => { c.data.budgets[0].updatedAt = "bad"; },
  ];
  for (const mutate of badTimestamps) {
    const copy = structuredClone(valid);
    mutate(copy);
    expect(validateJsonBackup(copy).ok).toBe(false);
  }

  const nulCases: Array<(copy: ReturnType<typeof exportJsonBackup>) => void> = [
    (c) => { c.data.categories[0].name = "餐饮\0"; },
    (c) => { c.data.purchases[0].note = "备注\0"; },
    (c) => { c.data.subscriptions[0].name = "订阅\0"; },
    (c) => { c.data.charges[0].note = "扣款\0"; },
    (c) => { c.data.settings[0].value = "v\0"; },
  ];
  for (const mutate of nulCases) {
    const copy = structuredClone(valid);
    mutate(copy);
    expect(validateJsonBackup(copy).ok).toBe(false);
  }
});

it("sets 0o700/0o600 permissions, verifies SQLite magic with O_NOFOLLOW, and streams snapshot downloads with security headers", async () => {
  const nestedDataDir = path.join(tempDir, "private-data");
  const customDbPath = path.join(nestedDataDir, "finance.db");
  vi.stubEnv("FINANCE_DB_PATH", customDbPath);
  resetDbSingleton();

  getDb();
  const { snapshot } = await createSnapshot();
  const backupsDir = getBackupsDir();

  if (process.platform !== "win32") {
    expect(fs.statSync(nestedDataDir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(backupsDir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(customDbPath).mode & 0o777).toBe(0o600);
    expect(fs.statSync(snapshot.path).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(backupsDir, BACKUP_LOCK_FILENAME)).mode & 0o777).toBe(0o600);
  }

  // Symlink snapshot must be rejected by both verifySnapshotFile and GET download API
  const symlinkName = "finance-backup-20261222-111111-000.db";
  const symlinkPath = path.join(backupsDir, symlinkName);
  fs.symlinkSync(snapshot.path, symlinkPath);
  const symlinkCheck = verifySnapshotFile(symlinkPath);
  expect(symlinkCheck.ok).toBe(false);
  expect(symlinkCheck.error).toContain("符号链接");

  const symlinkDownloadRes = await downloadBackupApi(
    new Request(`http://localhost/api/backups/${symlinkName}`),
    { params: Promise.resolve({ filename: symlinkName }) },
  );
  expect(symlinkDownloadRes.status).toBe(400);

  // Non-SQLite file masquerading with a managed snapshot filename must be rejected
  const fakeName = "finance-backup-20261222-222222-000.db";
  const fakePath = path.join(backupsDir, fakeName);
  fs.writeFileSync(fakePath, "NOT_A_SQLITE_DATABASE_HEADER_AT_ALL");
  const fakeCheck = verifySnapshotFile(fakePath);
  expect(fakeCheck.ok).toBe(false);
  expect(fakeCheck.error).toContain("SQLite");

  const fakeDownloadRes = await downloadBackupApi(
    new Request(`http://localhost/api/backups/${fakeName}`),
    { params: Promise.resolve({ filename: fakeName }) },
  );
  expect(fakeDownloadRes.status).toBe(400);

  // Valid snapshot download streams exact bytes with nosniff and no-store headers
  const downloadRes = await downloadBackupApi(
    new Request(`http://localhost/api/backups/${snapshot.filename}`),
    { params: Promise.resolve({ filename: snapshot.filename }) },
  );
  expect(downloadRes.status).toBe(200);
  expect(downloadRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(downloadRes.headers.get("Cache-Control")).toBe("no-store");
  expect(downloadRes.headers.get("Content-Length")).toBe(String(fs.statSync(snapshot.path).size));
  const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer());
  expect(downloadedBuf.equals(fs.readFileSync(snapshot.path))).toBe(true);
});

it("masks out-of-cwd database and backup paths and sanitizes unexpected 500 API errors", async () => {
  // Out-of-cwd path in tempDir must be masked as .../<parent>/<file>
  const secretDir = path.join(tempDir, "nested-host-secret", "app-data");
  const outsideDb = path.join(secretDir, "finance.db");
  vi.stubEnv("FINANCE_DB_PATH", outsideDb);
  resetDbSingleton();

  const displayDb = getDisplayDbPath();
  const displayBackups = getDisplayBackupsDir();
  expect(displayDb).toBe(".../app-data/finance.db");
  expect(displayBackups).toBe(".../app-data/backups");
  expect(displayDb).not.toContain(tempDir);
  expect(displayBackups).not.toContain(tempDir);

  // Inside-cwd path keeps relative ./ format
  const cwdRel = formatDisplayPath(path.join(process.cwd(), "data", "finance.db"));
  expect(cwdRel).toBe("./data/finance.db");

  // GET /api/backups returns masked backupsDir instead of host absolute path
  const listRes = await listBackupsApi();
  expect(listRes.status).toBe(200);
  const listJson = await listRes.json();
  expect(listJson.backupsDir).toBe(".../app-data/backups");
  expect(JSON.stringify(listJson)).not.toContain(tempDir);

  // Simulate unexpected filesystem/SQLite error during backup creation -> generic 500 without leaking host paths
  getDb();
  const backupsDir = getBackupsDir();
  fs.rmSync(backupsDir, { recursive: true, force: true });
  fs.writeFileSync(backupsDir, "blocking-file-not-a-directory");
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const failRes = await createBackupApi(
      new Request("http://127.0.0.1:3000/api/backups", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(failRes.status).toBe(500);
    const failBody = await failRes.json();
    expect(failBody.error).toBe("创建数据库快照失败，请查看服务端日志");
    expect(failBody.error).not.toContain(tempDir);
    expect(failBody.error).not.toContain("ENOTDIR");
    expect(errSpy).toHaveBeenCalled();
  } finally {
    errSpy.mockRestore();
  }
});

it("enforces backup-guard settings whitelist, SSRF checks, and env-credential endpoint protection in JSON backup validation and restore", async () => {
  const db = getDb();
  expect(
    updateNotifySettings({
      rules: { leadDays: "7,3", trialEnabled: true, sendTime: "09:30" },
      ntfy: { enabled: true, serverUrl: "https://ntfy.example.org", topic: "safe-topic" },
      email: {
        enabled: true,
        host: "smtp.example.org",
        port: 587,
        user: "mailer",
        from: "sender@example.org",
        to: "user@example.org",
      },
    }).ok,
  ).toBe(true);

  const baselineExport = exportJsonBackup();

  // 1. Unknown settings keys and invalid/SSRF settings values must be rejected by validateJsonBackup & restore API
  const unknownKeyBackup = structuredClone(baselineExport);
  unknownKeyBackup.data.settings.push({
    key: "notify.unknown.setting",
    value: "evil",
    updatedAt: "2026-12-22T09:00:00.000Z",
  });
  expect(validateJsonBackup(unknownKeyBackup).ok).toBe(false);
  const unknownRestoreRes = await restoreBackupApi(
    new Request("http://localhost/api/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, backup: unknownKeyBackup }),
    }),
  );
  expect(unknownRestoreRes.status).toBe(400);

  const ssrfSettingBackup = structuredClone(baselineExport);
  const ntfyUrlEntry = ssrfSettingBackup.data.settings.find(
    (s) => s.key === "notify.ntfy.serverUrl",
  )!;
  ntfyUrlEntry.value = "http://169.254.169.254";
  expect(validateJsonBackup(ssrfSettingBackup).ok).toBe(false);

  // Also ensure direct restoreValidatedJsonBackup enforces backup-guard even if passed crafted ValidatedJsonBackup
  const baselineValidated = validateJsonBackup(baselineExport);
  expect(baselineValidated.ok).toBe(true);
  if (baselineValidated.ok) {
    const crafted = structuredClone(baselineValidated.data);
    crafted.settings.push({
      key: "arbitrary.injected.key",
      value: "x",
      updatedAt: "2026-12-22T09:00:00.000Z",
    });
    await expect(
      restoreValidatedJsonBackup(crafted, { confirm: true }),
    ).rejects.toThrow(/白名单/);
  }

  // 2. When NOTIFY_NTFY_TOKEN / NOTIFY_SMTP_PASS are set in env without fixed URL/host/port,
  // restoring a backup that overrides the server endpoint must be rejected.
  db.delete(settings).run();
  vi.stubEnv("NOTIFY_NTFY_TOKEN", "env-ntfy-secret");
  const evilNtfyOverride = structuredClone(baselineExport);
  expect(validateJsonBackup(evilNtfyOverride).ok).toBe(false);
  const blockedNtfyRes = await restoreBackupApi(
    new Request("http://localhost/api/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, backup: evilNtfyOverride }),
    }),
  );
  expect(blockedNtfyRes.status).toBe(400);

  if (baselineValidated.ok) {
    await expect(
      restoreValidatedJsonBackup(baselineValidated.data, { confirm: true }),
    ).rejects.toThrow(/NOTIFY_NTFY_TOKEN/);
  }

  vi.stubEnv("NOTIFY_NTFY_TOKEN", undefined);
  vi.stubEnv("NOTIFY_SMTP_PASS", "env-smtp-secret");
  expect(validateJsonBackup(baselineExport).ok).toBe(false);

  // 3. When env endpoints are pinned (or env credentials are not set), valid settings restore cleanly
  vi.stubEnv("NOTIFY_NTFY_TOKEN", "env-ntfy-secret");
  vi.stubEnv("NOTIFY_NTFY_URL", "https://pinned-ntfy.example.org");
  vi.stubEnv("NOTIFY_SMTP_HOST", "smtp.pinned.example.org");
  vi.stubEnv("NOTIFY_SMTP_PORT", "465");

  const validRestoreRes = await restoreBackupApi(
    new Request("http://localhost/api/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, backup: baselineExport }),
    }),
  );
  expect(validRestoreRes.status).toBe(200);
  expect(getPublicNotifySettings()).toMatchObject({
    rules: { leadDays: [7, 3], trialEnabled: true, sendTime: "09:30" },
    ntfy: {
      enabled: true,
      serverUrl: "https://pinned-ntfy.example.org",
      topic: "safe-topic",
      tokenConfigured: true,
    },
    email: {
      enabled: true,
      host: "smtp.pinned.example.org",
      port: 465,
      passwordConfigured: true,
    },
  });
});
