import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const SQLITE_HEADER_MAGIC = Buffer.from("SQLite format 3\0", "ascii");

export function ensurePrivateDir(dirPath: string): void {
  const resolved = path.resolve(/*turbopackIgnore: true*/ dirPath);
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  const sysTmp = path.resolve(/*turbopackIgnore: true*/ tmpdir());
  if (resolved !== "/" && resolved !== sysTmp) {
    try {
      fs.chmodSync(resolved, 0o700);
    } catch {
      // Ignore on filesystems/platforms without POSIX chmod support
    }
  }
}

export function chmodPrivateFile(filePath: string): void {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Ignore on filesystems/platforms without POSIX chmod support
  }
}

export function chmodSqliteFiles(dbPath: string): void {
  for (const target of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]) {
    if (fs.existsSync(target)) {
      chmodPrivateFile(target);
    }
  }
}

export type SqliteOpenCheckResult =
  | { ok: true; size: number }
  | { ok: false; reason: "not_found" | "symlink" | "not_file" | "empty" | "not_sqlite"; error: string };

/**
 * Opens a candidate SQLite file with O_RDONLY | O_NOFOLLOW (rejecting symlinks atomically),
 * verifies it is a regular file, and checks the exact 16-byte "SQLite format 3\0" magic header.
 */
export function verifySqliteFileHeaderSync(filePath: string): SqliteOpenCheckResult {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, flags);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      return { ok: false, reason: "not_file", error: "快照路径不是常规文件" };
    }
    if (stat.size === 0) {
      return { ok: false, reason: "empty", error: "快照文件为空" };
    }
    if (stat.size < SQLITE_HEADER_MAGIC.length) {
      return { ok: false, reason: "not_sqlite", error: "快照文件不是有效的 SQLite 数据库格式" };
    }
    const header = Buffer.allocUnsafe(SQLITE_HEADER_MAGIC.length);
    let offset = 0;
    while (offset < SQLITE_HEADER_MAGIC.length) {
      const read = fs.readSync(fd, header, offset, SQLITE_HEADER_MAGIC.length - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    if (offset < SQLITE_HEADER_MAGIC.length || !header.equals(SQLITE_HEADER_MAGIC)) {
      return { ok: false, reason: "not_sqlite", error: "快照文件不是有效的 SQLite 数据库格式" };
    }
    return { ok: true, size: stat.size };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "ENOENT") {
      return { ok: false, reason: "not_found", error: "快照文件不存在" };
    }
    if (code === "ELOOP") {
      return { ok: false, reason: "symlink", error: "拒绝访问符号链接快照文件" };
    }
    throw err;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close failure
      }
    }
  }
}

export type OpenSqliteHandleResult =
  | { ok: true; handle: fs.promises.FileHandle; size: number }
  | { ok: false; status: 400 | 404; error: string };

/**
 * Opens a SQLite snapshot with O_RDONLY | O_NOFOLLOW and verifies its 16-byte magic header
 * before returning the open FileHandle for zero-TOCTOU streaming download.
 */
export async function openSqliteSnapshotForStreaming(
  filePath: string,
): Promise<OpenSqliteHandleResult> {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let handle: fs.promises.FileHandle | null = null;
  let keepOpen = false;
  try {
    handle = await fs.promises.open(filePath, flags);
    const stat = await handle.stat();
    if (!stat.isFile()) {
      return { ok: false, status: 400, error: "快照路径不是常规文件" };
    }
    if (stat.size < SQLITE_HEADER_MAGIC.length) {
      return { ok: false, status: 400, error: "快照文件不是有效的 SQLite 数据库格式" };
    }
    const header = Buffer.allocUnsafe(SQLITE_HEADER_MAGIC.length);
    let offset = 0;
    while (offset < SQLITE_HEADER_MAGIC.length) {
      const { bytesRead } = await handle.read(
        header,
        offset,
        SQLITE_HEADER_MAGIC.length - offset,
        offset,
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset < SQLITE_HEADER_MAGIC.length || !header.equals(SQLITE_HEADER_MAGIC)) {
      return { ok: false, status: 400, error: "快照文件不是有效的 SQLite 数据库格式" };
    }
    keepOpen = true;
    return { ok: true, handle, size: stat.size };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "ENOENT") {
      return { ok: false, status: 404, error: "快照文件不存在" };
    }
    if (code === "ELOOP") {
      return { ok: false, status: 400, error: "拒绝下载符号链接快照文件" };
    }
    throw err;
  } finally {
    if (handle !== null && !keepOpen) {
      await handle.close().catch(() => undefined);
    }
  }
}
