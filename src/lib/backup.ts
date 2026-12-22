import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { asc, sql } from "drizzle-orm";
import { getDb, getDbFilePath, getSqlite } from "@/db";
import { DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import { categories, purchases, subscriptions } from "@/db/schema";
import { isValidDateString, type BillingCycle, type SubscriptionStatus } from "./finance";
import {
  validateCategoryPayload,
  validatePurchasePayload,
  validateSubscriptionPayload,
  type ValidationResult,
} from "./validation";

export const DEFAULT_BACKUP_KEEP = 14;
export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const AUTO_BACKUP_CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const JSON_BACKUP_SCHEMA_VERSION = 1;
export const JSON_BACKUP_APP_ID = "finance-tracker";
export const MAX_RESTORE_BODY_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_SMALL_BODY_BYTES = 16 * 1024; // 16 KB
export const MAIN_BACKUP_TABLES = ["categories", "purchases", "subscriptions"] as const;
export const SNAPSHOT_FILENAME_PREFIX = "finance-backup-";
export const BACKUP_LOCK_FILENAME = ".backup.lock";
export const DEFAULT_BACKUP_LOCK_TIMEOUT_MS = 30_000;
export const DEFAULT_BACKUP_LOCK_STALE_MS = 120_000;
export const BACKUP_LOCK_POLL_INTERVAL_MS = 25;

const MANAGED_SNAPSHOT_FILENAME_RE =
  /^finance-backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})(?:-(\d{3}))?\.db$/;

export interface TableRowCounts {
  categories: number;
  purchases: number;
  subscriptions: number;
}

export interface SnapshotVerificationResult {
  ok: boolean;
  integrityOk: boolean;
  integrityMessages: string[];
  rowCountsMatch: boolean | null;
  counts: TableRowCounts | null;
  expectedCounts?: TableRowCounts;
  error?: string;
}

export interface SnapshotInfo {
  filename: string;
  path: string;
  createdAt: string;
  sizeBytes: number;
  verified: boolean;
  status: "valid" | "corrupt";
  integrityOk: boolean;
  counts: TableRowCounts | null;
  error?: string;
}

export type PublicSnapshotInfo = Omit<SnapshotInfo, "path">;

export function toPublicSnapshotInfo(snapshot: SnapshotInfo): PublicSnapshotInfo {
  return {
    filename: snapshot.filename,
    createdAt: snapshot.createdAt,
    sizeBytes: snapshot.sizeBytes,
    verified: snapshot.verified,
    status: snapshot.status,
    integrityOk: snapshot.integrityOk,
    counts: snapshot.counts,
    error: snapshot.error,
  };
}

export interface CreateSnapshotResult {
  snapshot: SnapshotInfo;
  verification: SnapshotVerificationResult;
  prunedFilenames: string[];
}

export interface AutoBackupResult {
  ran: boolean;
  reason: "disabled" | "fresh" | "missing" | "expired";
  snapshot?: SnapshotInfo;
  latestSnapshot?: SnapshotInfo;
  prunedFilenames?: string[];
}

export interface BackupCategoryRecord {
  id: number;
  name: string;
  color: string;
  isPreset: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface BackupPurchaseRecord {
  id?: number;
  name: string;
  provider: string;
  paymentMethod: string;
  currency: string;
  originalAmountCents: number;
  amountCents: number;
  categoryId: number;
  categoryName?: string;
  purchaseDate: string;
  channel: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface BackupSubscriptionRecord {
  id?: number;
  name: string;
  provider: string;
  paymentMethod: string;
  currency: string;
  originalAmountCents: number;
  amountCents: number;
  autoRenew: boolean;
  trialEndDate: string | null;
  billingCycle: BillingCycle;
  startDate: string;
  nextBillingDate: string;
  status: SubscriptionStatus;
  categoryId: number;
  categoryName?: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface JsonBackupPayload {
  schemaVersion: number;
  app: string;
  exportedAt: string;
  data: {
    categories: BackupCategoryRecord[];
    purchases: Array<BackupPurchaseRecord & { id: number; categoryName: string }>;
    subscriptions: Array<BackupSubscriptionRecord & { id: number; categoryName: string }>;
  };
}

export interface ValidatedJsonBackup {
  schemaVersion: number;
  exportedAt: string;
  categories: BackupCategoryRecord[];
  purchases: BackupPurchaseRecord[];
  subscriptions: BackupSubscriptionRecord[];
}

export interface JsonRestorePreview {
  valid: true;
  schemaVersion: number;
  exportedAt: string;
  willImport: TableRowCounts;
  currentCounts: TableRowCounts;
}

export interface JsonRestoreResult {
  preRestoreSnapshot: SnapshotInfo;
  imported: TableRowCounts;
  replaced: TableRowCounts;
}

declare global {
  var __financeBackupLock: Promise<void> | undefined;
  var __financeBackupSchedulerStarted: boolean | undefined;
  var __financeBackupTimer: ReturnType<typeof setInterval> | undefined;
  var __financeBackupStartupPromise: Promise<AutoBackupResult> | undefined;
}

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

export function getBackupsDir(dbPath: string = getDbFilePath()): string {
  return path.join(path.dirname(dbPath), "backups");
}

export function getDisplayBackupsDir(): string {
  const fullPath = getBackupsDir();
  const rel = path.relative(/*turbopackIgnore: true*/ process.cwd(), fullPath);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    return `./${rel.split(path.sep).join("/")}`;
  }
  return fullPath;
}

export function isAutoBackupEnabled(): boolean {
  const raw = process.env.BACKUP_ENABLED?.trim().toLowerCase();
  return raw !== "false";
}

export function getBackupKeepCount(raw: string | undefined = process.env.BACKUP_KEEP): number {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return DEFAULT_BACKUP_KEEP;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return DEFAULT_BACKUP_KEEP;
  }
  return parsed;
}

export function isValidSnapshotFilename(filename: string): boolean {
  const match = MANAGED_SNAPSHOT_FILENAME_RE.exec(filename);
  if (!match) {
    return false;
  }
  const [, year, month, day, hh, mm, ss] = match;
  if (!isValidDateString(`${year}-${month}-${day}`)) {
    return false;
  }
  const hour = Number(hh);
  const minute = Number(mm);
  const second = Number(ss);
  return (
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59 &&
    second >= 0 &&
    second <= 59
  );
}

export function resolveSafeSnapshotPath(
  filename: string,
  backupsDir: string = getBackupsDir(),
): string | null {
  if (!isValidSnapshotFilename(filename)) {
    return null;
  }
  const resolvedDir = path.resolve(/*turbopackIgnore: true*/ backupsDir);
  const resolvedFile = path.resolve(/*turbopackIgnore: true*/ resolvedDir, filename);
  if (!resolvedFile.startsWith(`${resolvedDir}${path.sep}`)) {
    return null;
  }
  return resolvedFile;
}

export function formatSnapshotTimestamp(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${y}${m}${d}-${hh}${mm}${ss}-${ms}`;
}

function generateUniqueSnapshotFilename(backupsDir: string, now: Date): string {
  const stamp = formatSnapshotTimestamp(now);
  const base = `${SNAPSHOT_FILENAME_PREFIX}${stamp}`;
  let candidate = `${base}.db`;
  let seq = 1;
  while (fs.existsSync(path.join(backupsDir, candidate))) {
    candidate = `${base}-${String(seq).padStart(3, "0")}.db`;
    seq += 1;
  }
  return candidate;
}

export function readTableRowCounts(sqlite: Database.Database): TableRowCounts {
  const countTable = (table: (typeof MAIN_BACKUP_TABLES)[number]): number => {
    const row = sqlite.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get() as
      | { count: number | bigint }
      | undefined;
    return Number(row?.count ?? 0);
  };

  return {
    categories: countTable("categories"),
    purchases: countTable("purchases"),
    subscriptions: countTable("subscriptions"),
  };
}

export function verifySnapshotFile(
  snapshotPath: string,
  expectedCounts?: TableRowCounts,
): SnapshotVerificationResult {
  if (!fs.existsSync(snapshotPath)) {
    return {
      ok: false,
      integrityOk: false,
      integrityMessages: [],
      rowCountsMatch: expectedCounts ? false : null,
      counts: null,
      expectedCounts,
      error: "快照文件不存在",
    };
  }

  const stat = fs.lstatSync(snapshotPath);
  if (!stat.isFile() || stat.size === 0) {
    return {
      ok: false,
      integrityOk: false,
      integrityMessages: [],
      rowCountsMatch: expectedCounts ? false : null,
      counts: null,
      expectedCounts,
      error: stat.size === 0 ? "快照文件为空" : "快照路径不是常规文件",
    };
  }

  let snapDb: Database.Database | null = null;
  try {
    snapDb = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    const rows = snapDb.pragma("integrity_check") as Array<{ integrity_check?: string }>;
    const integrityMessages = rows
      .map((r) => String(r.integrity_check ?? "").trim())
      .filter(Boolean);
    const integrityOk = integrityMessages.length === 1 && integrityMessages[0] === "ok";

    let counts: TableRowCounts | null = null;
    let tableError: string | undefined;
    try {
      counts = readTableRowCounts(snapDb);
    } catch (err) {
      tableError = err instanceof Error ? err.message : "读取快照数据表失败";
    }

    const rowCountsMatch =
      expectedCounts && counts
        ? counts.categories === expectedCounts.categories &&
          counts.purchases === expectedCounts.purchases &&
          counts.subscriptions === expectedCounts.subscriptions
        : expectedCounts
          ? false
          : null;

    const ok = integrityOk && counts !== null && (rowCountsMatch === null || rowCountsMatch);
    let error: string | undefined;
    if (!integrityOk) {
      error = `SQLite integrity_check 未通过: ${integrityMessages.join("; ") || "未知错误"}`;
    } else if (tableError) {
      error = tableError;
    } else if (rowCountsMatch === false) {
      error = "快照主要表行数与当前数据库不一致";
    }

    return {
      ok,
      integrityOk,
      integrityMessages,
      rowCountsMatch,
      counts,
      expectedCounts,
      error,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "无法打开快照数据库";
    return {
      ok: false,
      integrityOk: false,
      integrityMessages: [message],
      rowCountsMatch: expectedCounts ? false : null,
      counts: null,
      expectedCounts,
      error: message,
    };
  } finally {
    snapDb?.close();
  }
}

export interface BackupLockOptions {
  timeoutMs?: number;
  staleMs?: number;
  pollIntervalMs?: number;
  heartbeatIntervalMs?: number;
  backupsDir?: string;
}

interface LockFilePayload {
  pid: number;
  hostname: string;
  token: string;
  createdAt: number;
}

export interface StaleLockCandidate {
  raw: string;
  token?: string;
  pid?: number;
  hostname?: string;
  createdAt?: number;
}

function isPidAlive(pid: number): boolean | null {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return null;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") {
      return false;
    }
    if (code === "EPERM") {
      return true;
    }
    return null;
  }
}

function inspectLockStaleness(
  lockPath: string,
  staleMs: number,
): { stale: false } | { stale: true; candidate: StaleLockCandidate } {
  try {
    const stat = fs.lstatSync(lockPath);
    const raw = fs.readFileSync(lockPath, "utf-8");
    const now = Date.now();
    const mtimeExpired = now - stat.mtimeMs >= staleMs;

    let parsed: Partial<LockFilePayload> | null = null;
    try {
      const data = JSON.parse(raw) as unknown;
      if (isPlainRecord(data)) {
        parsed = data as Partial<LockFilePayload>;
      }
    } catch {
      parsed = null;
    }

    if (
      parsed &&
      typeof parsed.hostname === "string" &&
      parsed.hostname.trim() !== "" &&
      typeof parsed.pid === "number" &&
      Number.isSafeInteger(parsed.pid) &&
      parsed.pid > 0
    ) {
      if (parsed.hostname === os.hostname()) {
        const alive = isPidAlive(parsed.pid);
        if (alive === true) {
          return { stale: false };
        }
        if (alive === false) {
          return {
            stale: true,
            candidate: {
              raw,
              token: typeof parsed.token === "string" ? parsed.token : undefined,
              pid: parsed.pid,
              hostname: parsed.hostname,
              createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : undefined,
            },
          };
        }
      }

      // Different host or unable to determine process liveness: fall back to mtime timeout
      if (!mtimeExpired) {
        return { stale: false };
      }
      return {
        stale: true,
        candidate: {
          raw,
          token: typeof parsed.token === "string" ? parsed.token : undefined,
          pid: parsed.pid,
          hostname: parsed.hostname,
          createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : undefined,
        },
      };
    }

    // Unparseable or incomplete lock payload: only expire after staleMs timeout
    if (!mtimeExpired) {
      return { stale: false };
    }
    return { stale: true, candidate: { raw } };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { stale: false };
    }
    return { stale: false };
  }
}

function isSameLockCandidate(actualRaw: string, expected: StaleLockCandidate): boolean {
  if (actualRaw === expected.raw) {
    return true;
  }
  try {
    const actual = JSON.parse(actualRaw) as Partial<LockFilePayload>;
    return (
      typeof expected.token === "string" &&
      typeof actual.token === "string" &&
      actual.token === expected.token &&
      actual.pid === expected.pid &&
      actual.hostname === expected.hostname &&
      actual.createdAt === expected.createdAt
    );
  } catch {
    return false;
  }
}

export function tryReclaimStaleLock(
  lockPath: string,
  backupsDir: string,
  candidate: StaleLockCandidate,
  uniqueId: string = crypto.randomUUID(),
): boolean {
  const staleTmpPath = path.join(backupsDir, `${BACKUP_LOCK_FILENAME}.stale-${uniqueId}`);
  try {
    fs.renameSync(lockPath, staleTmpPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw err;
  }

  try {
    const movedRaw = fs.readFileSync(staleTmpPath, "utf-8");
    if (isSameLockCandidate(movedRaw, candidate)) {
      fs.unlinkSync(staleTmpPath);
      return true;
    }

    // Lock changed right before rename; restore slot if empty and abandon reclamation.
    try {
      fs.linkSync(staleTmpPath, lockPath);
    } catch {
      // Another lock already exists at lockPath
    }
    try {
      fs.unlinkSync(staleTmpPath);
    } catch {
      // Ignore cleanup failure
    }
    return false;
  } catch {
    return false;
  }
}

export async function acquireBackupFileLock(
  options: BackupLockOptions = {},
): Promise<() => void> {
  const backupsDir = options.backupsDir ?? getBackupsDir();
  const timeoutMs = options.timeoutMs ?? DEFAULT_BACKUP_LOCK_TIMEOUT_MS;
  const staleMs = options.staleMs ?? DEFAULT_BACKUP_LOCK_STALE_MS;
  const pollIntervalMs = options.pollIntervalMs ?? BACKUP_LOCK_POLL_INTERVAL_MS;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? Math.max(1000, Math.floor(staleMs / 3));

  fs.mkdirSync(backupsDir, { recursive: true });
  const lockPath = path.join(backupsDir, BACKUP_LOCK_FILENAME);
  const token = crypto.randomUUID();
  const hostname = os.hostname();
  const startedAt = Date.now();
  const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, flags, 0o600);
      try {
        const payload: LockFilePayload = {
          pid: process.pid,
          hostname,
          token,
          createdAt: Date.now(),
        };
        fs.writeFileSync(fd, JSON.stringify(payload), "utf-8");
      } finally {
        fs.closeSync(fd);
      }

      const heartbeatTimer = setInterval(() => {
        try {
          const currentRaw = fs.readFileSync(lockPath, "utf-8");
          const current = JSON.parse(currentRaw) as Partial<LockFilePayload>;
          if (current.token === token) {
            const now = new Date();
            fs.utimesSync(lockPath, now, now);
          }
        } catch {
          // Lock already removed
        }
      }, heartbeatIntervalMs);
      heartbeatTimer.unref();

      let released = false;
      return () => {
        if (released) return;
        released = true;
        clearInterval(heartbeatTimer);
        try {
          const currentRaw = fs.readFileSync(lockPath, "utf-8");
          const parsed = JSON.parse(currentRaw) as Partial<LockFilePayload>;
          if (parsed.token === token) {
            fs.unlinkSync(lockPath);
          }
        } catch {
          // Lock file already removed or unowned
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        throw err;
      }

      const inspection = inspectLockStaleness(lockPath, staleMs);
      if (inspection.stale) {
        tryReclaimStaleLock(lockPath, backupsDir, inspection.candidate, crypto.randomUUID());
        continue;
      }

      if (Date.now() - startedAt >= timeoutMs) {
        throw new Error("获取备份文件锁超时，可能有其他进程正在执行备份或恢复");
      }

      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }
}

export async function withBackupLock<T>(
  fn: () => Promise<T>,
  lockOptions?: BackupLockOptions,
): Promise<T> {
  const prev = globalThis.__financeBackupLock ?? Promise.resolve();
  let releaseMemoryLock!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseMemoryLock = resolve;
  });
  globalThis.__financeBackupLock = prev.then(() => current, () => current);
  await prev;
  try {
    const releaseFileLock = await acquireBackupFileLock(lockOptions);
    try {
      return await fn();
    } finally {
      releaseFileLock();
    }
  } finally {
    releaseMemoryLock();
  }
}

interface SnapshotFileEntry {
  filename: string;
  filePath: string;
  mtimeMs: number;
  sizeBytes: number;
}

function readSnapshotFileEntries(backupsDir: string): SnapshotFileEntry[] {
  if (!fs.existsSync(backupsDir)) {
    return [];
  }
  const entries = fs.readdirSync(backupsDir);
  const files: SnapshotFileEntry[] = [];
  for (const name of entries) {
    if (!isValidSnapshotFilename(name)) continue;
    const filePath = path.join(backupsDir, name);
    try {
      const stat = fs.lstatSync(filePath);
      if (stat.isSymbolicLink() || !stat.isFile()) continue;
      files.push({
        filename: name,
        filePath,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
      });
    } catch {
      // Ignore vanished files during concurrent rotation
    }
  }
  files.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) {
      return b.mtimeMs - a.mtimeMs;
    }
    return b.filename.localeCompare(a.filename);
  });
  return files;
}

export function pruneSnapshots(
  keepCount: number = getBackupKeepCount(),
  backupsDir: string = getBackupsDir(),
): string[] {
  const keep = Math.max(1, Math.floor(keepCount));
  const files = readSnapshotFileEntries(backupsDir);
  if (files.length <= keep) {
    return [];
  }
  const toDelete = files.slice(keep);
  const deleted: string[] = [];
  for (const entry of toDelete) {
    try {
      fs.unlinkSync(entry.filePath);
      deleted.push(entry.filename);
    } catch {
      // Ignore already deleted file
    }
  }
  return deleted;
}

export function listSnapshots(backupsDir: string = getBackupsDir()): SnapshotInfo[] {
  const entries = readSnapshotFileEntries(backupsDir);
  return entries.map((entry) => {
    const verification = verifySnapshotFile(entry.filePath);
    return {
      filename: entry.filename,
      path: entry.filePath,
      createdAt: new Date(entry.mtimeMs).toISOString(),
      sizeBytes: entry.sizeBytes,
      verified: verification.ok,
      status: verification.ok ? "valid" : "corrupt",
      integrityOk: verification.integrityOk,
      counts: verification.counts,
      error: verification.error,
    };
  });
}

async function createSnapshotInternal(options?: {
  now?: Date;
  keep?: number;
  prune?: boolean;
}): Promise<CreateSnapshotResult> {
  const now = options?.now ?? new Date();
  const sqlite = getSqlite();
  const backupsDir = getBackupsDir();
  fs.mkdirSync(backupsDir, { recursive: true });

  const filename = generateUniqueSnapshotFilename(backupsDir, now);
  const tmpPath = path.join(backupsDir, `.tmp-${filename}`);
  const finalPath = path.join(backupsDir, filename);

  try {
    await sqlite.backup(tmpPath);
    const expectedCounts = readTableRowCounts(sqlite);
    const verification = verifySnapshotFile(tmpPath, expectedCounts);
    if (!verification.ok) {
      throw new Error(verification.error ?? "快照完整性校验失败");
    }

    fs.renameSync(tmpPath, finalPath);
    fs.utimesSync(finalPath, now, now);

    const prunedFilenames =
      options?.prune === false
        ? []
        : pruneSnapshots(options?.keep ?? getBackupKeepCount(), backupsDir);

    const stat = fs.statSync(finalPath);
    const snapshot: SnapshotInfo = {
      filename,
      path: finalPath,
      createdAt: now.toISOString(),
      sizeBytes: stat.size,
      verified: true,
      status: "valid",
      integrityOk: true,
      counts: verification.counts,
    };

    return { snapshot, verification, prunedFilenames };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

export async function createSnapshot(options?: {
  now?: Date;
  keep?: number;
  prune?: boolean;
}): Promise<CreateSnapshotResult> {
  return withBackupLock(() => createSnapshotInternal(options));
}

export async function ensureDailySnapshot(options?: {
  now?: Date;
  maxAgeMs?: number;
  keep?: number;
  forceEnabled?: boolean;
}): Promise<AutoBackupResult> {
  if (!options?.forceEnabled && !isAutoBackupEnabled()) {
    return { ran: false, reason: "disabled" };
  }

  return withBackupLock(async () => {
    const now = options?.now ?? new Date();
    const maxAgeMs = options?.maxAgeMs ?? AUTO_BACKUP_INTERVAL_MS;
    const snapshots = listSnapshots();
    const latestValid = snapshots.find((s) => s.verified);

    if (latestValid) {
      const ageMs = now.getTime() - new Date(latestValid.createdAt).getTime();
      if (ageMs < maxAgeMs) {
        return { ran: false, reason: "fresh", latestSnapshot: latestValid };
      }
    }

    const created = await createSnapshotInternal({
      now,
      keep: options?.keep,
    });

    return {
      ran: true,
      reason: latestValid ? "expired" : "missing",
      snapshot: created.snapshot,
      latestSnapshot: latestValid,
      prunedFilenames: created.prunedFilenames,
    };
  });
}

export function startAutoBackupScheduler(): void {
  if (globalThis.__financeBackupSchedulerStarted) {
    return;
  }
  globalThis.__financeBackupSchedulerStarted = true;

  if (!isAutoBackupEnabled()) {
    return;
  }

  const runCheck = () =>
    ensureDailySnapshot().catch((err) => {
      console.error("[backup] 自动快照失败:", err);
      return { ran: false, reason: "disabled" as const };
    });

  globalThis.__financeBackupStartupPromise = runCheck();

  const timer = setInterval(() => {
    void runCheck();
  }, AUTO_BACKUP_CHECK_INTERVAL_MS);
  timer.unref();
  globalThis.__financeBackupTimer = timer;
}

export function exportJsonBackup(now: Date = new Date()): JsonBackupPayload {
  const db = getDb();
  const categoryRows = db
    .select()
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.id))
    .all();

  const categoryNameById = new Map(categoryRows.map((c) => [c.id, c.name]));

  const purchaseRows = db.select().from(purchases).orderBy(asc(purchases.id)).all();
  const subscriptionRows = db.select().from(subscriptions).orderBy(asc(subscriptions.id)).all();

  return {
    schemaVersion: JSON_BACKUP_SCHEMA_VERSION,
    app: JSON_BACKUP_APP_ID,
    exportedAt: now.toISOString(),
    data: {
      categories: categoryRows.map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        isPreset: Boolean(c.isPreset),
        sortOrder: c.sortOrder,
        createdAt: c.createdAt,
      })),
      purchases: purchaseRows.map((p) => ({
        id: p.id,
        name: p.name,
        provider: p.provider,
        paymentMethod: p.paymentMethod,
        currency: p.currency,
        originalAmountCents: p.originalAmountCents,
        amountCents: p.amountCents,
        categoryId: p.categoryId,
        categoryName: categoryNameById.get(p.categoryId) ?? "",
        purchaseDate: p.purchaseDate,
        channel: p.channel,
        note: p.note,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      })),
      subscriptions: subscriptionRows.map((s) => ({
        id: s.id,
        name: s.name,
        provider: s.provider,
        paymentMethod: s.paymentMethod,
        currency: s.currency,
        originalAmountCents: s.originalAmountCents,
        amountCents: s.amountCents,
        autoRenew: Boolean(s.autoRenew),
        trialEndDate: s.trialEndDate,
        billingCycle: s.billingCycle,
        startDate: s.startDate,
        nextBillingDate: s.nextBillingDate,
        status: s.status,
        categoryId: s.categoryId,
        categoryName: categoryNameById.get(s.categoryId) ?? "",
        note: s.note,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })),
    },
  };
}

function parseOptionalPositiveId(rawId: unknown, label: string): ValidationResult<number | undefined> {
  if (rawId === undefined) {
    return { ok: true, data: undefined };
  }
  if (typeof rawId !== "number" || !Number.isSafeInteger(rawId) || rawId <= 0) {
    return { ok: false, error: `${label}的 ID 无效` };
  }
  return { ok: true, data: rawId };
}

function parseOptionalTimestamp(raw: unknown, fallback: string, label: string): ValidationResult<string> {
  if (raw === undefined) {
    return { ok: true, data: fallback };
  }
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: `${label}的时间戳格式无效` };
  }
  return { ok: true, data: raw.trim() };
}

export function validateJsonBackup(raw: unknown): ValidationResult<ValidatedJsonBackup> {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "备份 JSON 根节点必须为对象" };
  }

  if (raw.schemaVersion !== JSON_BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `备份 schema 版本不匹配（仅支持 v${JSON_BACKUP_SCHEMA_VERSION}，当前为 ${
        raw.schemaVersion === undefined ? "未指定" : String(raw.schemaVersion)
      }）`,
    };
  }

  if (raw.app !== undefined && raw.app !== JSON_BACKUP_APP_ID) {
    return { ok: false, error: "备份文件不属于 finance-tracker" };
  }

  if (!isPlainRecord(raw.data)) {
    return { ok: false, error: "备份缺少 data 字段" };
  }

  const { categories: rawCategories, purchases: rawPurchases, subscriptions: rawSubscriptions } = raw.data;
  if (!Array.isArray(rawCategories) || !Array.isArray(rawPurchases) || !Array.isArray(rawSubscriptions)) {
    return { ok: false, error: "备份 data 必须包含 categories、purchases、subscriptions 数组" };
  }
  if (rawCategories.length === 0) {
    return {
      ok: false,
      error: `备份分类列表不能为空，且必须包含默认分类「${DEFAULT_FALLBACK_CATEGORY_NAME}」`,
    };
  }

  const nowIso = new Date().toISOString();
  const exportedAt =
    typeof raw.exportedAt === "string" && raw.exportedAt.trim() ? raw.exportedAt.trim() : nowIso;

  const validatedCategories: BackupCategoryRecord[] = [];
  const categoryById = new Map<number, BackupCategoryRecord>();
  const categoryNames = new Set<string>();

  for (let i = 0; i < rawCategories.length; i += 1) {
    const item = rawCategories[i];
    if (!isPlainRecord(item)) {
      return { ok: false, error: `第 ${i + 1} 个分类格式无效` };
    }

    if (typeof item.id !== "number" || !Number.isSafeInteger(item.id) || item.id <= 0) {
      return { ok: false, error: `第 ${i + 1} 个分类缺少有效的正整数 id` };
    }
    if (categoryById.has(item.id)) {
      return { ok: false, error: `分类 id=${item.id} 重复` };
    }

    const parsedCategory = validateCategoryPayload(item);
    if (!parsedCategory.ok) {
      return { ok: false, error: `第 ${i + 1} 个分类无效：${parsedCategory.error}` };
    }

    if (item.color !== undefined && (typeof item.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(item.color.trim()))) {
      return { ok: false, error: `分类「${parsedCategory.data.name}」的颜色格式无效` };
    }

    if (categoryNames.has(parsedCategory.data.name)) {
      return { ok: false, error: `分类名称「${parsedCategory.data.name}」重复` };
    }

    const isPreset = item.isPreset === undefined ? false : item.isPreset;
    if (typeof isPreset !== "boolean") {
      return { ok: false, error: `分类「${parsedCategory.data.name}」的 isPreset 必须为布尔值` };
    }

    const sortOrder = item.sortOrder === undefined ? i + 1 : item.sortOrder;
    if (typeof sortOrder !== "number" || !Number.isSafeInteger(sortOrder)) {
      return { ok: false, error: `分类「${parsedCategory.data.name}」的 sortOrder 必须为整数` };
    }

    const createdAt = parseOptionalTimestamp(item.createdAt, nowIso, `分类「${parsedCategory.data.name}」`);
    if (!createdAt.ok) return createdAt;

    const record: BackupCategoryRecord = {
      id: item.id,
      name: parsedCategory.data.name,
      color: parsedCategory.data.color,
      isPreset,
      sortOrder,
      createdAt: createdAt.data,
    };

    categoryById.set(record.id, record);
    categoryNames.add(record.name);
    validatedCategories.push(record);
  }

  if (!categoryNames.has(DEFAULT_FALLBACK_CATEGORY_NAME)) {
    return {
      ok: false,
      error: `备份分类列表必须包含默认分类「${DEFAULT_FALLBACK_CATEGORY_NAME}」`,
    };
  }

  const validatedPurchases: BackupPurchaseRecord[] = [];
  const purchaseIds = new Set<number>();

  for (let i = 0; i < rawPurchases.length; i += 1) {
    const item = rawPurchases[i];
    if (!isPlainRecord(item)) {
      return { ok: false, error: `第 ${i + 1} 条购物记录格式无效` };
    }

    const idRes = parseOptionalPositiveId(item.id, `第 ${i + 1} 条购物记录`);
    if (!idRes.ok) return idRes;
    if (idRes.data !== undefined) {
      if (purchaseIds.has(idRes.data)) {
        return { ok: false, error: `购物记录 id=${idRes.data} 重复` };
      }
      purchaseIds.add(idRes.data);
    }

    const parsed = validatePurchasePayload(item);
    if (!parsed.ok) {
      return { ok: false, error: `第 ${i + 1} 条购物记录无效：${parsed.error}` };
    }

    const cat = categoryById.get(parsed.data.categoryId);
    if (!cat) {
      return {
        ok: false,
        error: `购物记录「${parsed.data.name}」引用的分类 ID ${parsed.data.categoryId} 不存在于备份分类列表中`,
      };
    }

    if (typeof item.categoryName === "string" && item.categoryName.trim() && item.categoryName.trim() !== cat.name) {
      return {
        ok: false,
        error: `购物记录「${parsed.data.name}」的分类名称（${item.categoryName}）与分类 ID ${parsed.data.categoryId}（${cat.name}）不一致`,
      };
    }

    const createdAt = parseOptionalTimestamp(item.createdAt, nowIso, `购物记录「${parsed.data.name}」`);
    if (!createdAt.ok) return createdAt;
    const updatedAt = parseOptionalTimestamp(item.updatedAt, createdAt.data, `购物记录「${parsed.data.name}」`);
    if (!updatedAt.ok) return updatedAt;

    validatedPurchases.push({
      id: idRes.data,
      ...parsed.data,
      categoryName: cat.name,
      createdAt: createdAt.data,
      updatedAt: updatedAt.data,
    });
  }

  const validatedSubscriptions: BackupSubscriptionRecord[] = [];
  const subscriptionIds = new Set<number>();

  for (let i = 0; i < rawSubscriptions.length; i += 1) {
    const item = rawSubscriptions[i];
    if (!isPlainRecord(item)) {
      return { ok: false, error: `第 ${i + 1} 条订阅记录格式无效` };
    }

    const idRes = parseOptionalPositiveId(item.id, `第 ${i + 1} 条订阅记录`);
    if (!idRes.ok) return idRes;
    if (idRes.data !== undefined) {
      if (subscriptionIds.has(idRes.data)) {
        return { ok: false, error: `订阅记录 id=${idRes.data} 重复` };
      }
      subscriptionIds.add(idRes.data);
    }

    if (typeof item.nextBillingDate !== "string" || !isValidDateString(item.nextBillingDate.trim())) {
      return { ok: false, error: `第 ${i + 1} 条订阅记录缺少有效的 nextBillingDate` };
    }
    if (item.status !== "active" && item.status !== "cancelled") {
      return { ok: false, error: `第 ${i + 1} 条订阅记录缺少有效的 status` };
    }
    if (typeof item.autoRenew !== "boolean") {
      return { ok: false, error: `第 ${i + 1} 条订阅记录缺少有效的 autoRenew 布尔值` };
    }

    const parsed = validateSubscriptionPayload(item);
    if (!parsed.ok) {
      return { ok: false, error: `第 ${i + 1} 条订阅记录无效：${parsed.error}` };
    }

    const cat = categoryById.get(parsed.data.categoryId);
    if (!cat) {
      return {
        ok: false,
        error: `订阅记录「${parsed.data.name}」引用的分类 ID ${parsed.data.categoryId} 不存在于备份分类列表中`,
      };
    }

    if (typeof item.categoryName === "string" && item.categoryName.trim() && item.categoryName.trim() !== cat.name) {
      return {
        ok: false,
        error: `订阅记录「${parsed.data.name}」的分类名称（${item.categoryName}）与分类 ID ${parsed.data.categoryId}（${cat.name}）不一致`,
      };
    }

    const createdAt = parseOptionalTimestamp(item.createdAt, nowIso, `订阅记录「${parsed.data.name}」`);
    if (!createdAt.ok) return createdAt;
    const updatedAt = parseOptionalTimestamp(item.updatedAt, createdAt.data, `订阅记录「${parsed.data.name}」`);
    if (!updatedAt.ok) return updatedAt;

    validatedSubscriptions.push({
      id: idRes.data,
      ...parsed.data,
      categoryName: cat.name,
      createdAt: createdAt.data,
      updatedAt: updatedAt.data,
    });
  }

  return {
    ok: true,
    data: {
      schemaVersion: JSON_BACKUP_SCHEMA_VERSION,
      exportedAt,
      categories: validatedCategories,
      purchases: validatedPurchases,
      subscriptions: validatedSubscriptions,
    },
  };
}

export function previewJsonRestore(raw: unknown): ValidationResult<JsonRestorePreview> {
  const validated = validateJsonBackup(raw);
  if (!validated.ok) {
    return validated;
  }

  const sqlite = getSqlite();
  const currentCounts = readTableRowCounts(sqlite);

  return {
    ok: true,
    data: {
      valid: true,
      schemaVersion: validated.data.schemaVersion,
      exportedAt: validated.data.exportedAt,
      willImport: {
        categories: validated.data.categories.length,
        purchases: validated.data.purchases.length,
        subscriptions: validated.data.subscriptions.length,
      },
      currentCounts,
    },
  };
}

export async function restoreValidatedJsonBackup(
  validated: ValidatedJsonBackup,
  options?: { confirm?: unknown; now?: Date; keep?: number },
): Promise<JsonRestoreResult> {
  if (options?.confirm !== true) {
    throw new Error("恢复操作需要明确确认参数 confirm: true");
  }

  return withBackupLock(async () => {
    const db = getDb();
    const sqlite = getSqlite();

    // Ensure pre-restore snapshot succeeds before mutating any data.
    const preRestore = await createSnapshotInternal({
      now: options?.now,
      keep: options?.keep,
    });

    const result = db.transaction((tx) => {
      const [{ value: oldCatCount }] = tx.select({ value: sql<number>`count(*)` }).from(categories).all();
      const [{ value: oldPurchaseCount }] = tx.select({ value: sql<number>`count(*)` }).from(purchases).all();
      const [{ value: oldSubCount }] = tx.select({ value: sql<number>`count(*)` }).from(subscriptions).all();

      const replaced: TableRowCounts = {
        categories: Number(oldCatCount),
        purchases: Number(oldPurchaseCount),
        subscriptions: Number(oldSubCount),
      };

      tx.delete(subscriptions).run();
      tx.delete(purchases).run();
      tx.delete(categories).run();

      const categoryIdMap = new Map<number, number>();
      for (const cat of validated.categories) {
        const inserted = tx
          .insert(categories)
          .values({
            id: cat.id,
            name: cat.name,
            color: cat.color,
            isPreset: cat.isPreset,
            sortOrder: cat.sortOrder,
            createdAt: cat.createdAt,
          })
          .returning({ id: categories.id })
          .get();
        categoryIdMap.set(cat.id, inserted.id);
      }

      for (const item of validated.purchases) {
        const mappedCategoryId = categoryIdMap.get(item.categoryId);
        if (mappedCategoryId === undefined) {
          throw new Error(`无法映射购物记录「${item.name}」的分类 ID ${item.categoryId}`);
        }
        tx.insert(purchases)
          .values({
            ...(item.id !== undefined ? { id: item.id } : {}),
            name: item.name,
            provider: item.provider,
            paymentMethod: item.paymentMethod,
            currency: item.currency,
            originalAmountCents: item.originalAmountCents,
            amountCents: item.amountCents,
            categoryId: mappedCategoryId,
            purchaseDate: item.purchaseDate,
            channel: item.channel,
            note: item.note,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          })
          .run();
      }

      for (const item of validated.subscriptions) {
        const mappedCategoryId = categoryIdMap.get(item.categoryId);
        if (mappedCategoryId === undefined) {
          throw new Error(`无法映射订阅记录「${item.name}」的分类 ID ${item.categoryId}`);
        }
        tx.insert(subscriptions)
          .values({
            ...(item.id !== undefined ? { id: item.id } : {}),
            name: item.name,
            provider: item.provider,
            paymentMethod: item.paymentMethod,
            currency: item.currency,
            originalAmountCents: item.originalAmountCents,
            amountCents: item.amountCents,
            autoRenew: item.autoRenew,
            trialEndDate: item.trialEndDate,
            billingCycle: item.billingCycle,
            startDate: item.startDate,
            nextBillingDate: item.nextBillingDate,
            status: item.status,
            categoryId: mappedCategoryId,
            note: item.note,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          })
          .run();
      }

      return {
        replaced,
        imported: {
          categories: validated.categories.length,
          purchases: validated.purchases.length,
          subscriptions: validated.subscriptions.length,
        },
      };
    });

    // Sanity check SQLite integrity after transactional replace
    const postCheck = readTableRowCounts(sqlite);
    if (
      postCheck.categories !== result.imported.categories ||
      postCheck.purchases !== result.imported.purchases ||
      postCheck.subscriptions !== result.imported.subscriptions
    ) {
      throw new Error("恢复后的表行数校验不一致");
    }

    return {
      preRestoreSnapshot: preRestore.snapshot,
      imported: result.imported,
      replaced: result.replaced,
    };
  });
}

export async function restoreFromJsonBackup(
  raw: unknown,
  options?: { confirm?: unknown; now?: Date; keep?: number },
): Promise<JsonRestoreResult> {
  if (options?.confirm !== true) {
    throw new Error("恢复操作需要明确确认参数 confirm: true");
  }

  const validated = validateJsonBackup(raw);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  return restoreValidatedJsonBackup(validated.data, options);
}

export type ReadJsonBodyResult =
  | { ok: true; empty: boolean; data: unknown }
  | { ok: false; status: 400 | 413; error: string };

function formatLimitLabel(maxBytes: number): string {
  if (maxBytes >= 1024 * 1024) {
    return `${(maxBytes / (1024 * 1024)).toFixed(0)} MB`;
  }
  if (maxBytes >= 1024) {
    return `${Math.ceil(maxBytes / 1024)} KB`;
  }
  return `${maxBytes} B`;
}

export async function readJsonBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<ReadJsonBodyResult> {
  const limitLabel = formatLimitLabel(maxBytes);
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `请求体过大，最大允许 ${limitLabel}`,
      };
    }
  }

  if (!request.body) {
    return { ok: true, empty: true, data: undefined };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          status: 413,
          error: `请求体过大，最大允许 ${limitLabel}`,
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return { ok: true, empty: true, data: undefined };
  }

  const text = Buffer.concat(chunks, totalBytes).toString("utf-8").trim();
  if (!text) {
    return { ok: true, empty: true, data: undefined };
  }

  try {
    return { ok: true, empty: false, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "请求体不是有效的 JSON" };
  }
}
