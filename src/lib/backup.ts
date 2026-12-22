import { fillCharges, insertChargeBatches, syncCharges } from "@/db/charges";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { asc, notInArray, sql } from "drizzle-orm";
import { formatDisplayPath, getDb, getDbFilePath, getSqlite, runMigrations } from "@/db";
import { DEFAULT_FALLBACK_CATEGORY_NAME } from "@/db/presets";
import {
  budgets,
  categories,
  charges,
  notificationLog,
  purchases,
  settings,
  subscriptions,
  type Charge,
} from "@/db/schema";
import { budgetKeyFor } from "./budgets";
import { missingChargeDates, getTodayDateString, isValidDateString, type BillingCycle, type SubscriptionStatus } from "./finance";
import {
  chmodPrivateFile,
  chmodSqliteFiles,
  ensurePrivateDir,
  verifySqliteFileHeaderSync,
} from "./fs-security";
import {
  filterBackupSettingsForExport,
  validateBackupSettingsForRestore,
} from "./notify/backup-guard";
import {
  SECRET_SETTING_KEYS,
  getEffectiveNotifySettings,
  readStoredNotifySettings,
} from "./notify/settings";
import type { NotifyChannel } from "./notify/types";
import {
  validateBudgetPayload,
  validatePayment,
  validateCategoryPayload,
  validatePurchasePayload,
  validateSubscriptionPayload,
  type ValidationResult,
} from "./validation";

export const DEFAULT_BACKUP_KEEP = 14;
export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const AUTO_BACKUP_CHECK_INTERVAL_MS = 60 * 60 * 1000;
export const JSON_BACKUP_SCHEMA_VERSION = 2;
export const JSON_BACKUP_APP_ID = "finance-tracker";
export const DEFAULT_BACKUP_JSON_MAX_MB = 50;
export const MAX_BACKUP_JSON_MAX_MB = 100;
export const MAX_BACKUP_JSON_DEPTH = 16;
export const MAX_CHARGE_NOTE_LENGTH = 500;
export const MAX_TIMESTAMP_LENGTH = 64;
export const BACKUP_TABLE_LIMITS = {
  categories: 1_000,
  purchases: 100_000,
  subscriptions: 10_000,
  charges: 200_000,
  settings: 500,
  budgets: 10_000,
} as const;

export function getJsonMaxBytes(raw = process.env.BACKUP_JSON_MAX_MB): number {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_BACKUP_JSON_MAX_MB * 1024 * 1024;
  }
  const mb = Number(trimmed);
  if (!Number.isFinite(mb) || mb <= 0) {
    return DEFAULT_BACKUP_JSON_MAX_MB * 1024 * 1024;
  }
  const clampedMb = Math.min(mb, MAX_BACKUP_JSON_MAX_MB);
  const bytes = Math.floor(clampedMb * 1024 * 1024);
  return bytes >= 1 ? bytes : DEFAULT_BACKUP_JSON_MAX_MB * 1024 * 1024;
}
export const MAX_RESTORE_BODY_BYTES = getJsonMaxBytes();
export const MAX_SMALL_BODY_BYTES = 16 * 1024; // 16 KB
export const MAIN_BACKUP_TABLES = ["categories", "purchases", "subscriptions"] as const;
export const SNAPSHOT_FILENAME_PREFIX = "finance-backup-";
export const BACKUP_LOCK_FILENAME = ".lock.sqlite";
export const DEFAULT_BACKUP_LOCK_TIMEOUT_MS = 30_000;
export const INITIAL_BACKUP_LOCK_BACKOFF_MS = 50;
export const MAX_BACKUP_LOCK_BACKOFF_MS = 1000;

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
  intervalMonths?: number;
  generatedThrough?: string | null;
  billingAnchor?: string | null;
  startDate: string;
  nextBillingDate: string;
  status: SubscriptionStatus;
  categoryId: number;
  categoryName?: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface BackupSettingRecord {
  key: string;
  value: string;
  updatedAt: string;
}

export interface BackupBudgetRecord {
  id?: number;
  budgetKey?: string;
  categoryId: number | null;
  categoryName?: string;
  month: string | null;
  amountCents: number;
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
    charges: Charge[];
    subscriptions: Array<BackupSubscriptionRecord & { id: number; categoryName: string }>;
    settings: BackupSettingRecord[];
    budgets: Array<BackupBudgetRecord & { id: number; budgetKey: string; categoryName: string }>;
  };
}

export interface ValidatedJsonBackup {
  schemaVersion: number;
  exportedAt: string;
  categories: BackupCategoryRecord[];
  purchases: BackupPurchaseRecord[];
  subscriptions: BackupSubscriptionRecord[];
  charges: Charge[];
  settings: BackupSettingRecord[];
  budgets: BackupBudgetRecord[];
}

export interface JsonRestorePreview {
  valid: true;
  schemaVersion: number;
  exportedAt: string;
  willImport: TableRowCounts & { charges: number; settings: number; budgets: number };
  currentCounts: TableRowCounts & { charges: number; settings: number; budgets: number };
}

export interface JsonRestoreResult {
  preRestoreSnapshot: SnapshotInfo;
  imported: TableRowCounts;
  replaced: TableRowCounts;
  importedSettingsCount: number;
  importedBudgetsCount: number;
  notifyCredentialChannels: NotifyChannel[];
}

declare global {
  var __financeBackupLock: Promise<void> | undefined;
  var __financeBackupSchedulerStarted: boolean | undefined;
  var __financeBackupTimer: ReturnType<typeof setInterval> | undefined;
  var __financeBackupStartupPromise: Promise<AutoBackupResult> | undefined;
}

const DANGEROUS_OBJECT_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const BACKUP_ROOT_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "app",
  "exportedAt",
  "data",
]);

const BACKUP_DATA_KEYS: ReadonlySet<string> = new Set([
  "categories",
  "purchases",
  "subscriptions",
  "charges",
  "settings",
  "budgets",
]);

const BACKUP_CATEGORY_KEYS: ReadonlySet<string> = new Set([
  "id",
  "name",
  "color",
  "isPreset",
  "sortOrder",
  "createdAt",
]);

const BACKUP_PURCHASE_KEYS: ReadonlySet<string> = new Set([
  "id",
  "name",
  "provider",
  "paymentMethod",
  "currency",
  "originalAmountCents",
  "amountCents",
  "categoryId",
  "categoryName",
  "purchaseDate",
  "channel",
  "note",
  "createdAt",
  "updatedAt",
]);

const BACKUP_SUBSCRIPTION_KEYS: ReadonlySet<string> = new Set([
  "id",
  "name",
  "provider",
  "paymentMethod",
  "currency",
  "originalAmountCents",
  "amountCents",
  "autoRenew",
  "trialEndDate",
  "billingCycle",
  "intervalMonths",
  "generatedThrough",
  "billingAnchor",
  "startDate",
  "nextBillingDate",
  "status",
  "categoryId",
  "categoryName",
  "note",
  "createdAt",
  "updatedAt",
]);

const BACKUP_CHARGE_KEYS: ReadonlySet<string> = new Set([
  "id",
  "subscriptionId",
  "dueDate",
  "status",
  "currency",
  "originalAmountCents",
  "amountCents",
  "paidAt",
  "note",
  "createdAt",
  "updatedAt",
]);

const BACKUP_SETTING_KEYS: ReadonlySet<string> = new Set([
  "key",
  "value",
  "updatedAt",
]);

const BACKUP_BUDGET_KEYS: ReadonlySet<string> = new Set([
  "id",
  "budgetKey",
  "categoryId",
  "categoryName",
  "month",
  "amountCents",
  "createdAt",
  "updatedAt",
]);

const ISO_TIMESTAMP_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return false;
  }
  const proto = Object.getPrototypeOf(raw);
  return proto === Object.prototype || proto === null;
}

export function assertAllowedKeys(
  record: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  label: string,
): ValidationResult<true> {
  for (const key of Object.getOwnPropertyNames(record)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) {
      return { ok: false, error: `${label}包含非法属性键（${key}）` };
    }
    if (!allowedKeys.has(key)) {
      return { ok: false, error: `${label}包含未知字段「${key}」` };
    }
  }
  return { ok: true, data: true };
}

function inspectJsonSafety(
  root: unknown,
  maxDepth: number = MAX_BACKUP_JSON_DEPTH,
): ValidationResult<true> {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 1 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const { value, depth } = current;
    if (typeof value === "string") {
      if (value.includes("\0")) {
        return { ok: false, error: "备份 JSON 字符串包含非法 NUL 空字符" };
      }
      continue;
    }
    if (!value || typeof value !== "object") {
      continue;
    }
    if (depth > maxDepth) {
      return { ok: false, error: `备份 JSON 嵌套深度超过最大限制（${maxDepth} 层）` };
    }
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) {
        stack.push({ value: value[i], depth: depth + 1 });
      }
      continue;
    }
    if (!isPlainRecord(value)) {
      return { ok: false, error: "备份 JSON 包含不支持的对象类型" };
    }
    for (const key of Object.getOwnPropertyNames(value)) {
      if (DANGEROUS_OBJECT_KEYS.has(key)) {
        return { ok: false, error: `备份 JSON 包含非法属性键（${key}）` };
      }
      if (key.includes("\0")) {
        return { ok: false, error: "备份 JSON 键名包含非法 NUL 空字符" };
      }
      stack.push({ value: value[key], depth: depth + 1 });
    }
  }
  return { ok: true, data: true };
}

export function isValidIsoTimestamp(raw: string): boolean {
  if (raw.length === 0 || raw.length > MAX_TIMESTAMP_LENGTH || raw.includes("\0")) {
    return false;
  }
  const match = ISO_TIMESTAMP_RE.exec(raw);
  if (!match) return false;
  const [, datePart, hhStr, mmStr, ssStr, , tz] = match;
  if (!isValidDateString(datePart)) return false;
  const hh = Number(hhStr);
  const mm = Number(mmStr);
  const ss = Number(ssStr);
  if (hh > 23 || mm > 59 || ss > 59) return false;
  if (tz !== "Z") {
    const tzHh = Number(tz.slice(1, 3));
    const tzMm = Number(tz.slice(4, 6));
    if (tzHh > 23 || tzMm > 59) return false;
  }
  return !Number.isNaN(Date.parse(raw));
}

export function getBackupsDir(dbPath: string = getDbFilePath()): string {
  return path.join(path.dirname(dbPath), "backups");
}

export function getDisplayBackupsDir(): string {
  return formatDisplayPath(getBackupsDir());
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
  try {
    const headerCheck = verifySqliteFileHeaderSync(snapshotPath);
    if (!headerCheck.ok) {
      return {
        ok: false,
        integrityOk: false,
        integrityMessages: [],
        rowCountsMatch: expectedCounts ? false : null,
        counts: null,
        expectedCounts,
        error: headerCheck.error,
      };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "无法读取快照文件";
    return {
      ok: false,
      integrityOk: false,
      integrityMessages: [],
      rowCountsMatch: expectedCounts ? false : null,
      counts: null,
      expectedCounts,
      error: message,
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

export class BackupLockBusyError extends Error {
  readonly status = 409;

  constructor(message = "另一个备份或恢复操作正在进行，请稍后重试") {
    super(message);
    this.name = "BackupLockBusyError";
  }
}

export class SnapshotNotFoundError extends Error {
  readonly status = 404;

  constructor(message = "快照文件不存在") {
    super(message);
    this.name = "SnapshotNotFoundError";
  }
}

export class SnapshotRestoreError extends Error {
  readonly status = 500;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SnapshotRestoreError";
  }
}

export interface BackupLockOptions {
  timeoutMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  backupsDir?: string;
}

export function getBackupLockTimeoutMs(
  raw: string | undefined = process.env.BACKUP_LOCK_TIMEOUT_MS,
): number {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return DEFAULT_BACKUP_LOCK_TIMEOUT_MS;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return DEFAULT_BACKUP_LOCK_TIMEOUT_MS;
  }
  return parsed;
}

export async function acquireBackupSqliteLock(
  options: BackupLockOptions = {},
): Promise<(commit?: boolean) => void> {
  const backupsDir = options.backupsDir ?? getBackupsDir();
  const timeoutMs = options.timeoutMs ?? getBackupLockTimeoutMs();
  const maxBackoffMs = Math.max(1, options.maxBackoffMs ?? MAX_BACKUP_LOCK_BACKOFF_MS);
  let delayMs = Math.max(1, Math.min(options.initialBackoffMs ?? INITIAL_BACKUP_LOCK_BACKOFF_MS, maxBackoffMs));

  ensurePrivateDir(backupsDir);
  const lockPath = path.join(backupsDir, BACKUP_LOCK_FILENAME);
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const lockDb = new Database(lockPath, { timeout: 0 });
    chmodPrivateFile(lockPath);
    try {
      lockDb.pragma("busy_timeout = 0");
      lockDb.exec("BEGIN EXCLUSIVE");

      let released = false;
      return (commit = true) => {
        if (released) return;
        released = true;
        try {
          if (lockDb.inTransaction) {
            lockDb.exec(commit ? "COMMIT" : "ROLLBACK");
          }
        } catch {
          // Best-effort commit/rollback before closing lock connection
        } finally {
          try {
            lockDb.close();
          } catch {
            // Ignore close failure
          }
        }
      };
    } catch (err) {
      try {
        lockDb.close();
      } catch {
        // Ignore close error after failed lock acquisition
      }
      const code = (err as { code?: string } | null)?.code;
      const isBusy =
        code === "SQLITE_BUSY" ||
        code === "SQLITE_BUSY_RECOVERY" ||
        code === "SQLITE_BUSY_SNAPSHOT";
      if (!isBusy) {
        throw err;
      }

      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new BackupLockBusyError();
      }

      const waitMs = Math.min(delayMs, maxBackoffMs, remainingMs);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      delayMs = Math.min(delayMs * 2, maxBackoffMs);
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
    const releaseSqliteLock = await acquireBackupSqliteLock(lockOptions);
    let succeeded = false;
    try {
      const result = await fn();
      succeeded = true;
      return result;
    } finally {
      releaseSqliteLock(succeeded);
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
  ensurePrivateDir(backupsDir);

  const filename = generateUniqueSnapshotFilename(backupsDir, now);
  const tmpPath = path.join(backupsDir, `.tmp-${filename}`);
  const finalPath = path.join(backupsDir, filename);

  try {
    await sqlite.backup(tmpPath);
    chmodPrivateFile(tmpPath);
    const expectedCounts = readTableRowCounts(sqlite);
    const verification = verifySnapshotFile(tmpPath, expectedCounts);
    if (!verification.ok) {
      throw new Error(verification.error ?? "快照完整性校验失败");
    }

    fs.renameSync(tmpPath, finalPath);
    fs.utimesSync(finalPath, now, now);
    chmodPrivateFile(finalPath);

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

// SQLite's backup API copies into the live database transactionally, preserving
// open connections, file permissions and journal handling.
async function copyIntoLiveDatabase(sourcePath: string) {
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    const dbFilePath = getDbFilePath();
    await source.backup(dbFilePath, { progress: ({ remainingPages }) => remainingPages });
    chmodSqliteFiles(dbFilePath);
  } finally {
    source.close();
  }
}

export async function restoreSnapshot(filename: string, confirm: boolean) {
  if (confirm !== true) throw new SnapshotRestoreError("恢复快照需要明确确认");
  return withBackupLock(async () => {
    const source = resolveSafeSnapshotPath(filename);
    if (!source) throw new SnapshotRestoreError("快照文件名无效");
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(source);
    } catch {
      throw new SnapshotNotFoundError();
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new SnapshotNotFoundError();
    }
    if (!verifySnapshotFile(source).ok) throw new SnapshotRestoreError("快照完整性校验失败");
    // Never prune the selected source or the rollback copy during restoration.
    const { snapshot } = await createSnapshotInternal({ prune: false });
    const sqlite = getSqlite();
    try {
      await copyIntoLiveDatabase(source);
      runMigrations(getDb());
      if (sqlite.pragma("integrity_check", { simple: true }) !== "ok" ||
          (sqlite.pragma("foreign_key_check") as unknown[]).length !== 0) {
        throw new SnapshotRestoreError("恢复后完整性校验失败");
      }
      // Check the application schema even if the snapshot claims to be up to date.
      getDb().select().from(subscriptions).limit(1).all();
      getDb().select().from(charges).limit(1).all();
      getDb().select().from(purchases).limit(1).all();
      getDb().select().from(categories).limit(1).all();
      getDb().select().from(settings).limit(1).all();
      getDb().select().from(notificationLog).limit(1).all();
      getDb().select().from(budgets).limit(1).all();
      return { preRestoreSnapshot: snapshot, imported: readTableRowCounts(sqlite) };
    } catch (error) {
      try {
        await copyIntoLiveDatabase(snapshot.path);
        if (!verifySnapshotFile(getDbFilePath(), snapshot.counts ?? undefined).ok) {
          throw new Error("rollback verification failed");
        }
      } catch {
        throw new SnapshotRestoreError(`自动回滚失败，请使用恢复前快照 ${snapshot.filename}`);
      }
      throw new SnapshotRestoreError("快照恢复失败，已回滚至原数据库", { cause: error });
    }
  });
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

  const runCheck = async (): Promise<AutoBackupResult> => {
    try {
      return await ensureDailySnapshot();
    } catch (err) {
      console.error("[backup] 自动快照失败:", err);
      return { ran: false, reason: "disabled" as const };
    }
  };

  globalThis.__financeBackupStartupPromise = runCheck();

  const timer = setInterval(() => {
    void runCheck();
  }, AUTO_BACKUP_CHECK_INTERVAL_MS);
  timer.unref();
  globalThis.__financeBackupTimer = timer;
}

export function exportJsonBackup(now: Date = new Date()): JsonBackupPayload {
  const db = getDb();
  syncCharges(db, getTodayDateString(now));
  const categoryRows = db
    .select()
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.id))
    .all();

  const categoryNameById = new Map(categoryRows.map((c) => [c.id, c.name]));

  const purchaseRows = db.select().from(purchases).orderBy(asc(purchases.id)).all();
  const subscriptionRows = db.select().from(subscriptions).orderBy(asc(subscriptions.id)).all();
  const settingRows = db
    .select()
    .from(settings)
    .where(notInArray(settings.key, Array.from(SECRET_SETTING_KEYS)))
    .orderBy(asc(settings.key))
    .all();
  const budgetRows = db.select().from(budgets).orderBy(asc(budgets.id)).all();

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
      charges: db.select().from(charges).orderBy(asc(charges.id)).all(),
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
        intervalMonths: s.intervalMonths,
        generatedThrough: s.generatedThrough,
        billingAnchor: s.billingAnchor,
        startDate: s.startDate,
        nextBillingDate: s.nextBillingDate,
        status: s.status,
        categoryId: s.categoryId,
        categoryName: categoryNameById.get(s.categoryId) ?? "",
        note: s.note,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })),
      settings: filterBackupSettingsForExport(
        settingRows.map((s) => ({
          key: s.key,
          value: s.value,
          updatedAt: s.updatedAt,
        })),
      ),
      budgets: budgetRows.map((b) => ({
        id: b.id,
        budgetKey: b.budgetKey,
        categoryId: b.categoryId,
        categoryName: b.categoryId !== null ? (categoryNameById.get(b.categoryId) ?? "") : "",
        month: b.month,
        amountCents: b.amountCents,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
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

function parseRequiredTimestamp(raw: unknown, label: string): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, error: `${label}的时间戳格式无效` };
  }
  const trimmed = raw.trim();
  if (!isValidIsoTimestamp(trimmed)) {
    return { ok: false, error: `${label}的时间戳格式或长度无效` };
  }
  return { ok: true, data: trimmed };
}

function parseOptionalTimestamp(raw: unknown, fallback: string, label: string): ValidationResult<string> {
  if (raw === undefined) {
    return { ok: true, data: fallback };
  }
  return parseRequiredTimestamp(raw, label);
}

function tryReadCurrentNotifySettings() {
  try {
    const dbPath = getDbFilePath();
    if (
      !globalThis.__financeDb &&
      !fs.existsSync(dbPath)
    ) {
      return undefined;
    }
    return readStoredNotifySettings();
  } catch {
    return undefined;
  }
}

export function validateJsonBackup(raw: unknown): ValidationResult<ValidatedJsonBackup> {
  const safetyRes = inspectJsonSafety(raw, MAX_BACKUP_JSON_DEPTH);
  if (!safetyRes.ok) {
    return safetyRes;
  }

  if (!isPlainRecord(raw)) {
    return { ok: false, error: "备份 JSON 根节点必须为对象" };
  }
  const rootKeysCheck = assertAllowedKeys(raw, BACKUP_ROOT_KEYS, "备份根节点");
  if (!rootKeysCheck.ok) return rootKeysCheck;

  if (raw.schemaVersion !== 1 && raw.schemaVersion !== JSON_BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `备份 schema 版本不匹配（支持 v1 和 v${JSON_BACKUP_SCHEMA_VERSION}，当前为 ${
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
  const dataKeysCheck = assertAllowedKeys(raw.data, BACKUP_DATA_KEYS, "备份 data 对象");
  if (!dataKeysCheck.ok) return dataKeysCheck;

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
  if (rawCategories.length > BACKUP_TABLE_LIMITS.categories) {
    return {
      ok: false,
      error: `备份分类数量超过上限（最多 ${BACKUP_TABLE_LIMITS.categories} 条）`,
    };
  }
  if (rawPurchases.length > BACKUP_TABLE_LIMITS.purchases) {
    return {
      ok: false,
      error: `备份购物记录数量超过上限（最多 ${BACKUP_TABLE_LIMITS.purchases} 条）`,
    };
  }
  if (rawSubscriptions.length > BACKUP_TABLE_LIMITS.subscriptions) {
    return {
      ok: false,
      error: `备份订阅记录数量超过上限（最多 ${BACKUP_TABLE_LIMITS.subscriptions} 条）`,
    };
  }

  const nowIso = new Date().toISOString();
  const exportedAtRes = parseOptionalTimestamp(raw.exportedAt, nowIso, "导出时间");
  if (!exportedAtRes.ok) return exportedAtRes;
  const exportedAt = exportedAtRes.data;

  const validatedCategories: BackupCategoryRecord[] = [];
  const categoryById = new Map<number, BackupCategoryRecord>();
  const categoryNames = new Set<string>();

  for (let i = 0; i < rawCategories.length; i += 1) {
    const item = rawCategories[i];
    if (!isPlainRecord(item)) {
      return { ok: false, error: `第 ${i + 1} 个分类格式无效` };
    }
    const catKeysCheck = assertAllowedKeys(item, BACKUP_CATEGORY_KEYS, `第 ${i + 1} 个分类`);
    if (!catKeysCheck.ok) return catKeysCheck;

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
    const purchaseKeysCheck = assertAllowedKeys(item, BACKUP_PURCHASE_KEYS, `第 ${i + 1} 条购物记录`);
    if (!purchaseKeysCheck.ok) return purchaseKeysCheck;

    if (
      item.categoryName !== undefined &&
      (typeof item.categoryName !== "string" || item.categoryName.length > 128)
    ) {
      return { ok: false, error: `第 ${i + 1} 条购物记录的分类名称格式无效` };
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
    const subKeysCheck = assertAllowedKeys(item, BACKUP_SUBSCRIPTION_KEYS, `第 ${i + 1} 条订阅记录`);
    if (!subKeysCheck.ok) return subKeysCheck;

    if (
      item.categoryName !== undefined &&
      (typeof item.categoryName !== "string" || item.categoryName.length > 128)
    ) {
      return { ok: false, error: `第 ${i + 1} 条订阅记录的分类名称格式无效` };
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

    const billingAnchor = item.billingAnchor ?? null;
    if (billingAnchor !== null && (typeof billingAnchor !== "string" || !isValidDateString(billingAnchor))) {
      return { ok: false, error: "扣费锚点日期无效" };
    }
    if (raw.schemaVersion === 2 && typeof item.generatedThrough !== "string") {
      return { ok: false, error: "v2 订阅缺少扣款生成日期" };
    }
    const generatedThrough = item.generatedThrough ?? null;
    if (generatedThrough !== null && (typeof generatedThrough !== "string" || !isValidDateString(generatedThrough))) {
      return { ok: false, error: "订阅扣款生成日期无效" };
    }
    validatedSubscriptions.push({
      billingAnchor,
      generatedThrough: raw.schemaVersion === 1 ? "" : generatedThrough,
      id: idRes.data,
      ...parsed.data,
      categoryName: cat.name,
      createdAt: createdAt.data,
      updatedAt: updatedAt.data,
    });
  }

  if (raw.schemaVersion === 1 && raw.data.charges !== undefined) {
    return { ok: false, error: "含扣款记录的备份必须使用 v2" };
  }
  const rawCharges = raw.schemaVersion === 1 ? [] : raw.data.charges;
  if (!Array.isArray(rawCharges)) return { ok: false, error: "扣款记录须为数组" };
  if (rawCharges.length > BACKUP_TABLE_LIMITS.charges) {
    return {
      ok: false,
      error: `备份扣款记录数量超过上限（最多 ${BACKUP_TABLE_LIMITS.charges} 条）`,
    };
  }
  const validatedCharges: Charge[] = [];
  const ids = new Set<number>();
  const dates = new Set<string>();
  for (let i = 0; i < rawCharges.length; i += 1) {
    const item = rawCharges[i];
    const invalid = { ok: false as const, error: "扣款记录无效或重复" };
    if (!isPlainRecord(item)) return invalid;
    const chargeKeysCheck = assertAllowedKeys(item, BACKUP_CHARGE_KEYS, `第 ${i + 1} 条扣款记录`);
    if (!chargeKeysCheck.ok) return chargeKeysCheck;

    const { id, subscriptionId, dueDate, status, paidAt, note, createdAt, updatedAt } = item;
    if (typeof note !== "string" || note.length > MAX_CHARGE_NOTE_LENGTH) {
      return { ok: false, error: `第 ${i + 1} 条扣款记录备注须为不超过 ${MAX_CHARGE_NOTE_LENGTH} 个字符的文本` };
    }
    const createdRes = parseRequiredTimestamp(createdAt, `第 ${i + 1} 条扣款记录`);
    if (!createdRes.ok) return createdRes;
    const updatedRes = parseRequiredTimestamp(updatedAt, `第 ${i + 1} 条扣款记录`);
    if (!updatedRes.ok) return updatedRes;

    let normalizedPaidAt: string | null = null;
    if (status === "paid") {
      const paidRes = parseRequiredTimestamp(paidAt, `第 ${i + 1} 条扣款记录 paidAt`);
      if (!paidRes.ok) return paidRes;
      normalizedPaidAt = paidRes.data;
    } else if (paidAt !== null && paidAt !== "") {
      return invalid;
    }

    const payment = validatePayment(item);
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || ids.has(id) ||
        typeof subscriptionId !== "number" || !subscriptionIds.has(subscriptionId) ||
        typeof dueDate !== "string" || !isValidDateString(dueDate) || dates.has(subscriptionId + "/" + dueDate) ||
        (status !== "paid" && status !== "pending" && status !== "skipped") ||
        !payment.ok) return invalid;
    ids.add(id);
    dates.add(subscriptionId + "/" + dueDate);
    const { currency, amountCents, originalAmountCents } = payment.data;
    validatedCharges.push({
      id,
      subscriptionId,
      dueDate,
      status,
      paidAt: normalizedPaidAt,
      note,
      createdAt: createdRes.data,
      updatedAt: updatedRes.data,
      currency,
      amountCents,
      originalAmountCents,
    });
  }

  const validatedSettings: BackupSettingRecord[] = [];
  if (raw.data.settings !== undefined) {
    if (!Array.isArray(raw.data.settings)) {
      return { ok: false, error: "备份 settings 字段必须为数组" };
    }
    if (raw.data.settings.length > BACKUP_TABLE_LIMITS.settings) {
      return {
        ok: false,
        error: `备份设置项数量超过上限（最多 ${BACKUP_TABLE_LIMITS.settings} 条）`,
      };
    }
    for (let i = 0; i < raw.data.settings.length; i += 1) {
      const item = raw.data.settings[i];
      if (!isPlainRecord(item)) {
        return { ok: false, error: `第 ${i + 1} 条设置项格式无效` };
      }
      const settingKeysCheck = assertAllowedKeys(item, BACKUP_SETTING_KEYS, `第 ${i + 1} 条设置项`);
      if (!settingKeysCheck.ok) return settingKeysCheck;
      const updatedAt = parseOptionalTimestamp(item.updatedAt, nowIso, `设置项第 ${i + 1} 条`);
      if (!updatedAt.ok) return updatedAt;
    }

    const settingsGuard = validateBackupSettingsForRestore(raw.data.settings, {
      nowIso,
      env: process.env,
      currentSettings: tryReadCurrentNotifySettings(),
    });
    if (!settingsGuard.ok) {
      return settingsGuard;
    }
    validatedSettings.push(...settingsGuard.data);
  }

  const validatedBudgets: BackupBudgetRecord[] = [];
  if (raw.data.budgets !== undefined) {
    if (!Array.isArray(raw.data.budgets)) {
      return { ok: false, error: "备份 budgets 字段必须为数组" };
    }
    if (raw.data.budgets.length > BACKUP_TABLE_LIMITS.budgets) {
      return {
        ok: false,
        error: `备份预算记录数量超过上限（最多 ${BACKUP_TABLE_LIMITS.budgets} 条）`,
      };
    }
    const budgetIds = new Set<number>();
    const seenBudgetKeys = new Set<string>();
    for (let i = 0; i < raw.data.budgets.length; i += 1) {
      const item = raw.data.budgets[i];
      if (!isPlainRecord(item)) {
        return { ok: false, error: `第 ${i + 1} 条预算记录格式无效` };
      }
      const budgetKeysCheck = assertAllowedKeys(item, BACKUP_BUDGET_KEYS, `第 ${i + 1} 条预算记录`);
      if (!budgetKeysCheck.ok) return budgetKeysCheck;

      if (
        item.categoryName !== undefined &&
        (typeof item.categoryName !== "string" || item.categoryName.length > 128)
      ) {
        return { ok: false, error: `第 ${i + 1} 条预算记录的分类名称格式无效` };
      }

      const idRes = parseOptionalPositiveId(item.id, `第 ${i + 1} 条预算记录`);
      if (!idRes.ok) return idRes;
      if (idRes.data !== undefined) {
        if (budgetIds.has(idRes.data)) {
          return { ok: false, error: `预算记录 id=${idRes.data} 重复` };
        }
        budgetIds.add(idRes.data);
      }

      const parsedBudget = validateBudgetPayload(item);
      if (!parsedBudget.ok) {
        return { ok: false, error: `第 ${i + 1} 条预算记录无效：${parsedBudget.error}` };
      }

      let expectedCategoryName = "";
      if (parsedBudget.data.categoryId !== null) {
        const cat = categoryById.get(parsedBudget.data.categoryId);
        if (!cat) {
          return {
            ok: false,
            error: `第 ${i + 1} 条预算记录引用的分类 ID ${parsedBudget.data.categoryId} 不存在于备份分类列表中`,
          };
        }
        expectedCategoryName = cat.name;
      }

      if (
        typeof item.categoryName === "string" &&
        item.categoryName.trim() &&
        item.categoryName.trim() !== expectedCategoryName
      ) {
        return {
          ok: false,
          error: `第 ${i + 1} 条预算记录的分类名称（${item.categoryName}）与分类 ID 不一致`,
        };
      }

      const canonicalKey = budgetKeyFor(parsedBudget.data.categoryId, parsedBudget.data.month);
      if (
        item.budgetKey !== undefined &&
        (typeof item.budgetKey !== "string" || item.budgetKey !== canonicalKey)
      ) {
        return { ok: false, error: `第 ${i + 1} 条预算记录的 budgetKey 无效` };
      }
      if (seenBudgetKeys.has(canonicalKey)) {
        return { ok: false, error: `预算记录 ${canonicalKey} 重复` };
      }
      seenBudgetKeys.add(canonicalKey);

      const createdAt = parseOptionalTimestamp(item.createdAt, nowIso, `第 ${i + 1} 条预算记录`);
      if (!createdAt.ok) return createdAt;
      const updatedAt = parseOptionalTimestamp(item.updatedAt, createdAt.data, `第 ${i + 1} 条预算记录`);
      if (!updatedAt.ok) return updatedAt;

      validatedBudgets.push({
        id: idRes.data,
        budgetKey: canonicalKey,
        categoryId: parsedBudget.data.categoryId,
        categoryName: expectedCategoryName,
        month: parsedBudget.data.month,
        amountCents: parsedBudget.data.amountCents,
        createdAt: createdAt.data,
        updatedAt: updatedAt.data,
      });
    }
  }

  return {
    ok: true,
    data: {
      schemaVersion: raw.schemaVersion,
      exportedAt,
      categories: validatedCategories,
      purchases: validatedPurchases,
      subscriptions: validatedSubscriptions,
      charges: validatedCharges,
      settings: validatedSettings,
      budgets: validatedBudgets,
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
        charges: validated.data.schemaVersion === 1
          ? validated.data.subscriptions.reduce((sum, sub) => sum +
            missingChargeDates({ ...sub, generatedThrough: "" }, getTodayDateString()).length, 0)
          : validated.data.charges.length,
        settings: validated.data.settings.length,
        budgets: validated.data.budgets.length,
      },
      currentCounts: {
        ...currentCounts,
        charges: Number(sqlite.prepare("SELECT count(*) FROM subscription_charges").pluck().get()),
        settings: Number(sqlite.prepare("SELECT count(*) FROM settings").pluck().get()),
        budgets: Number(sqlite.prepare("SELECT count(*) FROM budgets").pluck().get()),
      },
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

    const currentSettings = readStoredNotifySettings();
    const settingsGuard = validateBackupSettingsForRestore(validated.settings, {
      env: process.env,
      currentSettings,
    });
    if (!settingsGuard.ok) {
      throw new Error(settingsGuard.error);
    }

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

      tx.delete(notificationLog).run();
      tx.delete(settings).run();
      tx.delete(budgets).run();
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
            intervalMonths: item.intervalMonths,
            generatedThrough: item.generatedThrough,
            billingAnchor: item.billingAnchor,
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

      if (validated.schemaVersion === 1) fillCharges(tx, getTodayDateString(), true);
      else insertChargeBatches(tx, validated.charges);

      for (const item of settingsGuard.data) {
        tx.insert(settings)
          .values({
            key: item.key,
            value: item.value,
            updatedAt: item.updatedAt,
          })
          .run();
      }

      for (const item of validated.budgets) {
        const mappedCategoryId =
          item.categoryId === null ? null : categoryIdMap.get(item.categoryId);
        if (item.categoryId !== null && mappedCategoryId === undefined) {
          throw new Error(`无法映射预算记录的分类 ID ${item.categoryId}`);
        }
        const resolvedCatId = mappedCategoryId ?? null;
        tx.insert(budgets)
          .values({
            ...(item.id !== undefined ? { id: item.id } : {}),
            budgetKey: budgetKeyFor(resolvedCatId, item.month),
            categoryId: resolvedCatId,
            month: item.month,
            amountCents: item.amountCents,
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
        importedSettingsCount: settingsGuard.data.length,
        importedBudgetsCount: validated.budgets.length,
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

    const notifyCredentialChannels: NotifyChannel[] = [];
    if (settingsGuard.data.length > 0) {
      const { settings: effectiveNotify, envOverrides } = getEffectiveNotifySettings();
      if (
        (effectiveNotify.ntfy.enabled || effectiveNotify.ntfy.topic.trim().length > 0) &&
        !effectiveNotify.ntfy.token.trim() &&
        !envOverrides.ntfyToken
      ) {
        notifyCredentialChannels.push("ntfy");
      }
      if (
        (effectiveNotify.telegram.enabled || effectiveNotify.telegram.chatId.trim().length > 0) &&
        !effectiveNotify.telegram.botToken.trim() &&
        !envOverrides.telegramBotToken
      ) {
        notifyCredentialChannels.push("telegram");
      }
      if (
        (effectiveNotify.email.enabled ||
          effectiveNotify.email.host.trim().length > 0 ||
          effectiveNotify.email.user.trim().length > 0) &&
        !effectiveNotify.email.password.trim() &&
        !envOverrides.emailPassword
      ) {
        notifyCredentialChannels.push("email");
      }
    }

    return {
      preRestoreSnapshot: preRestore.snapshot,
      imported: result.imported,
      replaced: result.replaced,
      importedSettingsCount: result.importedSettingsCount,
      importedBudgetsCount: result.importedBudgetsCount,
      notifyCredentialChannels,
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
