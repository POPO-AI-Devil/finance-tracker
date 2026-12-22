import { syncCharges } from "./charges";
import { getTodayDateString } from "../lib/finance";
import { chmodSqliteFiles, ensurePrivateDir } from "../lib/fs-security";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { count } from "drizzle-orm";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";
import { PRESET_CATEGORIES } from "./presets";

export type FinanceDatabase = BetterSQLite3Database<typeof schema>;

declare global {
  var __financeDb: FinanceDatabase | undefined;
  var __financeSqlite: Database.Database | undefined;
  var __financeDbPath: string | undefined;
  var __financeDbInitialized: boolean | undefined;
}

export function getDbFilePath(): string {
  const configured = process.env.FINANCE_DB_PATH?.trim();
  if (configured) {
    return path.isAbsolute(configured)
      ? configured
      : path.resolve(/*turbopackIgnore: true*/ process.cwd(), configured);
  }
  return path.join(process.cwd(), "data", "finance.db");
}

export function formatDisplayPath(fullPath: string): string {
  const resolved = path.resolve(/*turbopackIgnore: true*/ fullPath);
  const rel = path.relative(/*turbopackIgnore: true*/ process.cwd(), resolved);
  if (rel === "") {
    return ".";
  }
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    return `./${rel.split(path.sep).join("/")}`;
  }
  const baseName = path.basename(resolved);
  const parentName = path.basename(path.dirname(resolved));
  return parentName ? `.../${parentName}/${baseName}` : `.../${baseName}`;
}

export function getDisplayDbPath(): string {
  return formatDisplayPath(getDbFilePath());
}

function getMigrationsFolder(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "drizzle");
}

export function ensurePresetCategories(db: FinanceDatabase): void {
  const [{ value: existingCount }] = db.select({ value: count() }).from(schema.categories).all();
  if (existingCount > 0) {
    return;
  }

  const now = new Date().toISOString();
  db.insert(schema.categories)
    .values(
      PRESET_CATEGORIES.map((cat) => ({
        name: cat.name,
        color: cat.color,
        isPreset: true,
        sortOrder: cat.sortOrder,
        createdAt: now,
      })),
    )
    .onConflictDoNothing()
    .run();
}

export function runMigrations(db: FinanceDatabase): void {
  const migrationsFolder = getMigrationsFolder();
  if (fs.existsSync(migrationsFolder)) {
    migrate(db, { migrationsFolder });
    syncCharges(db, getTodayDateString(), true);
  }
}

export function getDb(): FinanceDatabase {
  const dbPath = getDbFilePath();

  if (globalThis.__financeDb && globalThis.__financeDbPath === dbPath) {
    if (!globalThis.__financeDbInitialized) {
      runMigrations(globalThis.__financeDb);
      ensurePresetCategories(globalThis.__financeDb);
      globalThis.__financeDbInitialized = true;
    }
    return globalThis.__financeDb;
  }

  ensurePrivateDir(path.dirname(dbPath));
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  const db = drizzle(sqlite, { schema });
  runMigrations(db);
  ensurePresetCategories(db);
  chmodSqliteFiles(dbPath);

  globalThis.__financeSqlite = sqlite;
  globalThis.__financeDb = db;
  globalThis.__financeDbPath = dbPath;
  globalThis.__financeDbInitialized = true;

  return db;
}

export function getSqlite(): Database.Database {
  getDb();
  if (!globalThis.__financeSqlite) {
    throw new Error("SQLite connection was not initialized");
  }
  return globalThis.__financeSqlite;
}
