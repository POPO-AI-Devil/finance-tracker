import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { getDbFilePath } from "@/db";

function tryTightenKeyPermissions(path: string): void {
  try {
    const stat = lstatSync(path);
    if (stat.isFile() && (stat.mode & 0o777) !== 0o600) {
      chmodSync(path, 0o600);
    }
  } catch {
    // Best-effort permission hardening; missing key files still fail on readFileSync.
  }
}

// SQLite snapshots are downloadable. Keep the key outside the database.
function readKey(create: boolean): Buffer {
  const path = getDbFilePath() + ".notify-key";
  if (create) {
    try {
      writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  tryTightenKeyPermissions(path);
  return readFileSync(path);
}

export function sealSecret(field: string, value: string): string {
  if (!value) return "";
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", readKey(true), nonce);
  cipher.setAAD(Buffer.from(field));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64");
}

export type OpenSecretResult =
  | { status: "empty"; value: "" }
  | { status: "ok"; value: string }
  | { status: "unreadable"; value: ""; rawCiphertext: string };

export function openSecretDetail(field: string, value?: string): OpenSecretResult {
  if (!value) return { status: "empty", value: "" };
  try {
    const data = Buffer.from(value, "base64");
    const cipher = createDecipheriv("aes-256-gcm", readKey(false), data.subarray(0, 12));
    cipher.setAAD(Buffer.from(field));
    cipher.setAuthTag(data.subarray(12, 28));
    return {
      status: "ok",
      value: Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8"),
    };
  } catch {
    console.error(`[notify] 无法读取 ${field}，请恢复 .notify-key 或重新配置凭据`);
    return { status: "unreadable", value: "", rawCiphertext: value };
  }
}

export function openSecret(field: string, value?: string): string {
  return openSecretDetail(field, value).value;
}
