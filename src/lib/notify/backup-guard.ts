import type { ValidationResult } from "@/lib/validation";
import { validateNtfyServerUrlPolicy, validateSmtpHostPolicy } from "./network-guard";
import { normalizeSendTimeInput, parseLeadDaysInput } from "./rules";
import {
  DEFAULT_NTFY_SERVER_URL,
  DEFAULT_SMTP_PORT,
  SECRET_SETTING_KEYS,
  SETTING_KEYS,
  validateEmailFromField,
  validateEmailToField,
  validateSafeSingleLine,
} from "./settings";
import type { NotifySettings } from "./types";

export interface BackupSettingRecord {
  key: string;
  value: string;
  updatedAt: string;
}

export const BACKUP_ALLOWED_SETTING_KEYS: ReadonlySet<string> = new Set<string>(
  Object.values(SETTING_KEYS).filter((key) => !SECRET_SETTING_KEYS.has(key)),
);

const ALLOWED_SETTING_ENTRY_FIELDS = new Set(["key", "value", "updatedAt"]);
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_BACKUP_SETTINGS_COUNT = 100;

function isSafePlainRecord(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return false;
  }
  for (const key of Object.keys(raw)) {
    if (PROTOTYPE_KEYS.has(key)) {
      return false;
    }
  }
  return true;
}

function parseBooleanSettingValue(raw: string, label: string): ValidationResult<string> {
  const lower = raw.trim().toLowerCase();
  if (lower === "true" || lower === "1") {
    return { ok: true, data: "true" };
  }
  if (lower === "false" || lower === "0") {
    return { ok: true, data: "false" };
  }
  return { ok: false, error: `${label}必须为布尔值` };
}

function parseOptionalTimestamp(
  raw: unknown,
  fallbackIso: string,
  label: string,
): ValidationResult<string> {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, data: fallbackIso };
  }
  if (typeof raw !== "string" || raw.includes("\0") || raw.length > 64) {
    return { ok: false, error: `${label}的时间戳格式无效` };
  }
  const trimmed = raw.trim();
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: `${label}的时间戳格式无效` };
  }
  return { ok: true, data: trimmed };
}

export function isBackupAllowedSettingKey(key: string): boolean {
  return BACKUP_ALLOWED_SETTING_KEYS.has(key);
}

export function validateBackupSettingValue(
  key: string,
  value: string,
  env: Record<string, string | undefined> = process.env,
): ValidationResult<string> {
  if (!BACKUP_ALLOWED_SETTING_KEYS.has(key)) {
    return { ok: false, error: `设置项「${key}」不在允许的备份白名单中` };
  }
  if (typeof value !== "string" || value.length > 4096 || value.includes("\0")) {
    return { ok: false, error: `设置项「${key}」的 value 无效` };
  }

  switch (key) {
    case SETTING_KEYS.leadDays: {
      let input: unknown = value;
      if (value.trim().startsWith("[")) {
        try {
          input = JSON.parse(value) as unknown;
        } catch {
          return { ok: false, error: "提前提醒天数格式无效" };
        }
      }
      const parsed = parseLeadDaysInput(input);
      if (!parsed.ok) return parsed;
      return { ok: true, data: parsed.data.join(",") };
    }
    case SETTING_KEYS.trialEnabled:
      return parseBooleanSettingValue(value, "试用到期提醒开关");
    case SETTING_KEYS.sendTime:
      return normalizeSendTimeInput(value);
    case SETTING_KEYS.ntfyEnabled:
      return parseBooleanSettingValue(value, "ntfy 启用开关");
    case SETTING_KEYS.ntfyServerUrl:
      if (!value.trim()) {
        return { ok: true, data: "" };
      }
      return validateNtfyServerUrlPolicy(value, DEFAULT_NTFY_SERVER_URL, env);
    case SETTING_KEYS.ntfyTopic: {
      const topicRes = validateSafeSingleLine(value, "ntfy Topic", 128);
      if (!topicRes.ok) return topicRes;
      if (topicRes.data && /[\s/\\?#]/.test(topicRes.data)) {
        return { ok: false, error: "ntfy Topic 不能包含空格或 / ? # 等特殊字符" };
      }
      return { ok: true, data: topicRes.data };
    }
    case SETTING_KEYS.telegramEnabled:
      return parseBooleanSettingValue(value, "Telegram 启用开关");
    case SETTING_KEYS.telegramChatId:
      return validateSafeSingleLine(value, "Telegram Chat ID", 128);
    case SETTING_KEYS.emailEnabled:
      return parseBooleanSettingValue(value, "邮件启用开关");
    case SETTING_KEYS.emailHost:
      if (!value.trim()) {
        return { ok: true, data: "" };
      }
      return validateSmtpHostPolicy(value, env);
    case SETTING_KEYS.emailPort: {
      const trimmed = value.trim();
      if (!/^\d+$/.test(trimmed)) {
        return { ok: false, error: "SMTP 端口必须为 1 到 65535 之间的整数" };
      }
      const port = Number(trimmed);
      if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
        return { ok: false, error: "SMTP 端口必须为 1 到 65535 之间的整数" };
      }
      return { ok: true, data: String(port) };
    }
    case SETTING_KEYS.emailUser:
      return validateSafeSingleLine(value, "SMTP 用户名", 255);
    case SETTING_KEYS.emailFrom:
      return validateEmailFromField(value);
    case SETTING_KEYS.emailTo:
      return validateEmailToField(value);
    default:
      return { ok: false, error: `设置项「${key}」不在允许的备份白名单中` };
  }
}

export function filterBackupSettingsForExport<T extends BackupSettingRecord>(
  rows: readonly T[],
  env: Record<string, string | undefined> = process.env,
): T[] {
  const result: T[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.key !== "string") continue;
    const key = row.key.trim();
    if (SECRET_SETTING_KEYS.has(key) || !BACKUP_ALLOWED_SETTING_KEYS.has(key)) {
      continue;
    }
    if (seen.has(key)) continue;
    const checked = validateBackupSettingValue(key, row.value, env);
    if (!checked.ok) continue;
    seen.add(key);
    result.push({
      ...row,
      key,
      value: checked.data,
    });
  }
  return result;
}

export function validateBackupSettingsForExport<T extends BackupSettingRecord>(
  rows: readonly T[],
  env: Record<string, string | undefined> = process.env,
): ValidationResult<T[]> {
  const validated: T[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.key !== "string") {
      return { ok: false, error: "导出设置项格式无效" };
    }
    const key = row.key.trim();
    if (SECRET_SETTING_KEYS.has(key)) {
      return { ok: false, error: `导出设置项包含敏感凭据键「${key}」` };
    }
    if (!BACKUP_ALLOWED_SETTING_KEYS.has(key)) {
      return { ok: false, error: `设置项「${key}」不在允许的备份白名单中` };
    }
    if (seen.has(key)) {
      return { ok: false, error: `设置项 key=${key} 重复` };
    }
    seen.add(key);
    const checked = validateBackupSettingValue(key, row.value, env);
    if (!checked.ok) return checked;
    validated.push({
      ...row,
      key,
      value: checked.data,
    });
  }
  return { ok: true, data: validated };
}

export interface ValidateBackupSettingsOptions {
  nowIso?: string;
  env?: Record<string, string | undefined>;
  currentSettings?: Partial<NotifySettings>;
}

export function validateBackupSettingsForRestore(
  rawSettings: unknown,
  options: ValidateBackupSettingsOptions = {},
): ValidationResult<BackupSettingRecord[]> {
  if (rawSettings === undefined) {
    return { ok: true, data: [] };
  }
  if (!Array.isArray(rawSettings)) {
    return { ok: false, error: "备份 settings 字段必须为数组" };
  }
  if (rawSettings.length > MAX_BACKUP_SETTINGS_COUNT) {
    return { ok: false, error: `备份 settings 数量不能超过 ${MAX_BACKUP_SETTINGS_COUNT} 条` };
  }

  const nowIso = options.nowIso ?? new Date().toISOString();
  const env = options.env ?? process.env;
  const seenSettingKeys = new Set<string>();
  const validatedSettings: BackupSettingRecord[] = [];
  const byKey = new Map<string, string>();

  for (let i = 0; i < rawSettings.length; i += 1) {
    const item = rawSettings[i];
    if (!isSafePlainRecord(item)) {
      return { ok: false, error: `第 ${i + 1} 条设置项格式无效` };
    }
    for (const prop of Object.keys(item)) {
      if (!ALLOWED_SETTING_ENTRY_FIELDS.has(prop)) {
        return { ok: false, error: `第 ${i + 1} 条设置项包含未知字段「${prop}」` };
      }
    }
    if (
      typeof item.key !== "string" ||
      !item.key.trim() ||
      item.key.length > 256 ||
      /[\r\n\0]/.test(item.key)
    ) {
      return { ok: false, error: `第 ${i + 1} 条设置项的 key 无效` };
    }
    const key = item.key.trim();
    if (seenSettingKeys.has(key)) {
      return { ok: false, error: `设置项 key=${key} 重复` };
    }
    seenSettingKeys.add(key);

    if (typeof item.value !== "string" || item.value.length > 4096 || item.value.includes("\0")) {
      return { ok: false, error: `设置项「${key}」的 value 无效` };
    }
    const updatedAt = parseOptionalTimestamp(item.updatedAt, nowIso, `设置项「${key}」`);
    if (!updatedAt.ok) return updatedAt;

    // Encrypted credentials must never be imported from JSON backups.
    if (SECRET_SETTING_KEYS.has(key)) {
      continue;
    }

    const valueCheck = validateBackupSettingValue(key, item.value, env);
    if (!valueCheck.ok) {
      return valueCheck;
    }

    byKey.set(key, valueCheck.data);
    validatedSettings.push({
      key,
      value: valueCheck.data,
      updatedAt: updatedAt.data,
    });
  }

  // Prevent restoring backups that redirect env-supplied credentials to another endpoint.
  const hasEnvNtfyToken = Boolean(env.NOTIFY_NTFY_TOKEN?.trim());
  const rawEnvNtfyUrl = env.NOTIFY_NTFY_URL?.trim();
  const hasValidEnvNtfyUrl = Boolean(
    rawEnvNtfyUrl && validateNtfyServerUrlPolicy(rawEnvNtfyUrl, DEFAULT_NTFY_SERVER_URL, env).ok,
  );
  if (hasEnvNtfyToken && !hasValidEnvNtfyUrl && byKey.has(SETTING_KEYS.ntfyServerUrl)) {
    const incomingRaw = byKey.get(SETTING_KEYS.ntfyServerUrl) ?? "";
    const incomingUrl = incomingRaw || DEFAULT_NTFY_SERVER_URL;
    const currentUrl =
      options.currentSettings?.ntfy?.serverUrl?.trim() || DEFAULT_NTFY_SERVER_URL;
    if (incomingUrl !== currentUrl) {
      return {
        ok: false,
        error: "环境变量已配置 NOTIFY_NTFY_TOKEN 且未固定 NOTIFY_NTFY_URL，禁止从备份覆盖 ntfy 服务器地址",
      };
    }
  }

  const hasEnvSmtpPass = Boolean(
    env.NOTIFY_SMTP_PASS?.trim() || env.NOTIFY_SMTP_PASSWORD?.trim(),
  );
  const rawEnvSmtpHost = env.NOTIFY_SMTP_HOST?.trim();
  const hasValidEnvSmtpHost = Boolean(
    rawEnvSmtpHost && validateSmtpHostPolicy(rawEnvSmtpHost, env).ok,
  );
  const rawEnvSmtpPort = env.NOTIFY_SMTP_PORT?.trim();
  const hasValidEnvSmtpPort = Boolean(
    rawEnvSmtpPort &&
      /^\d+$/.test(rawEnvSmtpPort) &&
      Number(rawEnvSmtpPort) >= 1 &&
      Number(rawEnvSmtpPort) <= 65535,
  );

  if (hasEnvSmtpPass && !hasValidEnvSmtpHost && byKey.has(SETTING_KEYS.emailHost)) {
    const incomingHost = byKey.get(SETTING_KEYS.emailHost) ?? "";
    const currentHost = options.currentSettings?.email?.host?.trim() ?? "";
    if (incomingHost && incomingHost !== currentHost) {
      return {
        ok: false,
        error: "环境变量已配置 SMTP 密码且未固定 NOTIFY_SMTP_HOST，禁止从备份覆盖 SMTP 主机",
      };
    }
  }

  if (hasEnvSmtpPass && !hasValidEnvSmtpPort && byKey.has(SETTING_KEYS.emailPort)) {
    const incomingPort = byKey.get(SETTING_KEYS.emailPort) ?? "";
    const currentPort = String(options.currentSettings?.email?.port ?? DEFAULT_SMTP_PORT);
    if (incomingPort !== currentPort) {
      return {
        ok: false,
        error: "环境变量已配置 SMTP 密码且未固定 NOTIFY_SMTP_PORT，禁止从备份覆盖 SMTP 端口",
      };
    }
  }

  return { ok: true, data: validatedSettings };
}
