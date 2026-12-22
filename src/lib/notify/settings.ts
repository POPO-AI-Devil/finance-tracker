import { openSecretDetail, sealSecret } from "./secrets";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import type { ValidationResult } from "@/lib/validation";
import {
  parseNtfyServerUrlSyntax,
  validateNtfyServerUrlPolicy,
  validateSmtpHostPolicy,
} from "./network-guard";
import {
  DEFAULT_LEAD_DAYS,
  DEFAULT_SEND_TIME,
  DEFAULT_TRIAL_ENABLED,
  normalizeSendTimeInput,
  parseLeadDaysInput,
} from "./rules";
import { resolveConfiguredTimeZone } from "./timezone";
import type {
  EmailConfig,
  NotifyChannel,
  NotifyEnvOverrideMap,
  NotifySettings,
  NotifySettingsPatch,
  NtfyConfig,
  PublicNotifySettings,
  TelegramConfig,
} from "./types";

export const DEFAULT_NTFY_SERVER_URL = "https://ntfy.sh";
export const DEFAULT_SMTP_PORT = 587;

export const SETTING_KEYS = {
  leadDays: "notify.leadDays",
  trialEnabled: "notify.trialEnabled",
  sendTime: "notify.sendTime",
  ntfyEnabled: "notify.ntfy.enabled",
  ntfyServerUrl: "notify.ntfy.serverUrl",
  ntfyTopic: "notify.ntfy.topic",
  ntfyToken: "notify.ntfy.token",
  telegramEnabled: "notify.telegram.enabled",
  telegramBotToken: "notify.telegram.botToken",
  telegramChatId: "notify.telegram.chatId",
  emailEnabled: "notify.email.enabled",
  emailHost: "notify.email.host",
  emailPort: "notify.email.port",
  emailUser: "notify.email.user",
  emailPassword: "notify.email.password",
  emailFrom: "notify.email.from",
  emailTo: "notify.email.to",
} as const;

export const SECRET_SETTING_KEYS: ReadonlySet<string> = new Set<string>([
  SETTING_KEYS.ntfyToken,
  SETTING_KEYS.telegramBotToken,
  SETTING_KEYS.emailPassword,
]);

const ALL_SETTING_KEYS = Object.values(SETTING_KEYS);

export const TELEGRAM_BOT_TOKEN_RE = /^\d+:[A-Za-z0-9_-]+$/;
const SINGLE_EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const MAX_EMAIL_RECIPIENTS = 20;
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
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

function readEnvString(name: string): string | undefined {
  const raw = process.env[name];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readEnvBoolean(name: string): boolean | undefined {
  const raw = readEnvString(name);
  if (raw === undefined) return undefined;
  const lower = raw.toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes" || lower === "on") {
    return true;
  }
  if (lower === "false" || lower === "0" || lower === "no" || lower === "off") {
    return false;
  }
  return undefined;
}

function readEnvPort(name: string): number | undefined {
  const raw = readEnvString(name);
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < 1 || num > 65535) return undefined;
  return num;
}

function parseDbBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === "true" || lower === "1") return true;
  if (lower === "false" || lower === "0") return false;
  return fallback;
}

function parseDbPort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 65535) return fallback;
  return parsed;
}

function parseDbLeadDays(raw: string | undefined): number[] {
  if (!raw) return [...DEFAULT_LEAD_DAYS];
  try {
    const maybeJson = raw.trim().startsWith("[") ? (JSON.parse(raw) as unknown) : raw;
    const parsed = parseLeadDaysInput(maybeJson);
    if (parsed.ok) return parsed.data;
  } catch {
    // Fallback below
  }
  return [...DEFAULT_LEAD_DAYS];
}

function parseDbSendTime(raw: string | undefined): string {
  if (!raw) return DEFAULT_SEND_TIME;
  const parsed = normalizeSendTimeInput(raw);
  return parsed.ok ? parsed.data : DEFAULT_SEND_TIME;
}

export function normalizeNtfyServerUrl(raw: string): ValidationResult<string> {
  return validateNtfyServerUrlPolicy(raw, DEFAULT_NTFY_SERVER_URL);
}

export function validateSafeSingleLine(
  value: string,
  label: string,
  maxLength = 256,
): ValidationResult<string> {
  if (/[\r\n\0]/.test(value)) {
    return { ok: false, error: `${label}不能包含换行或空字符` };
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label}长度不能超过 ${maxLength} 个字符` };
  }
  return { ok: true, data: trimmed };
}

export function isValidSingleEmailAddress(email: string): boolean {
  if (!email || email.length > 254) return false;
  const atIdx = email.indexOf("@");
  if (atIdx <= 0 || atIdx > 64) return false;
  return SINGLE_EMAIL_RE.test(email);
}

export function validateEmailFromField(value: string): ValidationResult<string> {
  const lineCheck = validateSafeSingleLine(value, "发件人", 254);
  if (!lineCheck.ok) return lineCheck;
  const trimmed = lineCheck.data;
  if (!trimmed) return { ok: true, data: "" };
  if (trimmed.includes(",") || trimmed.includes(";") || /\s/.test(trimmed)) {
    return { ok: false, error: "发件人仅允许填写单个合法邮箱地址" };
  }
  if (!isValidSingleEmailAddress(trimmed)) {
    return { ok: false, error: "发件人邮箱格式无效" };
  }
  return { ok: true, data: trimmed };
}

export function validateEmailToField(value: string): ValidationResult<string> {
  const lineCheck = validateSafeSingleLine(value, "收件人", 320);
  if (!lineCheck.ok) return lineCheck;
  const trimmed = lineCheck.data;
  if (!trimmed) return { ok: true, data: "" };
  const parts = trimmed.split(",").map((p) => p.trim());
  if (parts.some((p) => !p)) {
    return { ok: false, error: "收件人列表包含空邮箱地址" };
  }
  if (parts.length > MAX_EMAIL_RECIPIENTS) {
    return { ok: false, error: `收件人数量不能超过 ${MAX_EMAIL_RECIPIENTS} 个` };
  }
  if (parts.some((p) => !isValidSingleEmailAddress(p))) {
    return { ok: false, error: "收件人包含格式无效的邮箱地址" };
  }
  return { ok: true, data: parts.join(", ") };
}

export function isNotifySchedulerDisabledByEnv(): boolean {
  return readEnvBoolean("NOTIFY_ENABLED") === false;
}

export interface UnreadableSecretCiphertexts {
  ntfyToken: string | null;
  telegramBotToken: string | null;
  emailPassword: string | null;
}

export interface UnreadableSecretFlags {
  ntfyToken: boolean;
  telegramBotToken: boolean;
  emailPassword: boolean;
}

export interface StoredNotifySettingsState {
  settings: NotifySettings;
  unreadableCiphertexts: UnreadableSecretCiphertexts;
}

export function readStoredNotifySettingsWithState(): StoredNotifySettingsState {
  const db = getDb();
  const rows = db
    .select()
    .from(settings)
    .where(inArray(settings.key, ALL_SETTING_KEYS))
    .all();
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const serverUrlRes = parseNtfyServerUrlSyntax(
    map.get(SETTING_KEYS.ntfyServerUrl) ?? DEFAULT_NTFY_SERVER_URL,
    DEFAULT_NTFY_SERVER_URL,
  );
  const ntfyTokenRes = openSecretDetail(
    SETTING_KEYS.ntfyToken,
    map.get(SETTING_KEYS.ntfyToken),
  );
  const tgBotTokenRes = openSecretDetail(
    SETTING_KEYS.telegramBotToken,
    map.get(SETTING_KEYS.telegramBotToken),
  );
  const emailPasswordRes = openSecretDetail(
    SETTING_KEYS.emailPassword,
    map.get(SETTING_KEYS.emailPassword),
  );

  return {
    settings: {
      rules: {
        leadDays: parseDbLeadDays(map.get(SETTING_KEYS.leadDays)),
        trialEnabled: parseDbBoolean(map.get(SETTING_KEYS.trialEnabled), DEFAULT_TRIAL_ENABLED),
        sendTime: parseDbSendTime(map.get(SETTING_KEYS.sendTime)),
      },
      ntfy: {
        enabled: parseDbBoolean(map.get(SETTING_KEYS.ntfyEnabled), false),
        serverUrl: serverUrlRes.ok ? serverUrlRes.data.url : DEFAULT_NTFY_SERVER_URL,
        topic: map.get(SETTING_KEYS.ntfyTopic) ?? "",
        token: ntfyTokenRes.value,
      },
      telegram: {
        enabled: parseDbBoolean(map.get(SETTING_KEYS.telegramEnabled), false),
        botToken: tgBotTokenRes.value,
        chatId: map.get(SETTING_KEYS.telegramChatId) ?? "",
      },
      email: {
        enabled: parseDbBoolean(map.get(SETTING_KEYS.emailEnabled), false),
        host: map.get(SETTING_KEYS.emailHost) ?? "",
        port: parseDbPort(map.get(SETTING_KEYS.emailPort), DEFAULT_SMTP_PORT),
        user: map.get(SETTING_KEYS.emailUser) ?? "",
        password: emailPasswordRes.value,
        from: map.get(SETTING_KEYS.emailFrom) ?? "",
        to: map.get(SETTING_KEYS.emailTo) ?? "",
      },
    },
    unreadableCiphertexts: {
      ntfyToken: ntfyTokenRes.status === "unreadable" ? ntfyTokenRes.rawCiphertext : null,
      telegramBotToken: tgBotTokenRes.status === "unreadable" ? tgBotTokenRes.rawCiphertext : null,
      emailPassword: emailPasswordRes.status === "unreadable" ? emailPasswordRes.rawCiphertext : null,
    },
  };
}

export function readStoredNotifySettings(): NotifySettings {
  return readStoredNotifySettingsWithState().settings;
}

export function applyEnvOverrides(base: NotifySettings): {
  settings: NotifySettings;
  envOverrides: NotifyEnvOverrideMap;
} {
  const envOverrides: NotifyEnvOverrideMap = {
    leadDays: false,
    trialEnabled: false,
    sendTime: false,
    ntfyEnabled: false,
    ntfyServerUrl: false,
    ntfyTopic: false,
    ntfyToken: false,
    telegramEnabled: false,
    telegramBotToken: false,
    telegramChatId: false,
    emailEnabled: false,
    emailHost: false,
    emailPort: false,
    emailUser: false,
    emailPassword: false,
    emailFrom: false,
    emailTo: false,
  };

  const resolved: NotifySettings = {
    rules: { ...base.rules, leadDays: [...base.rules.leadDays] },
    ntfy: { ...base.ntfy },
    telegram: { ...base.telegram },
    email: { ...base.email },
  };

  const envLeadDays = readEnvString("NOTIFY_LEAD_DAYS");
  if (envLeadDays !== undefined) {
    const parsed = parseLeadDaysInput(envLeadDays);
    if (parsed.ok) {
      resolved.rules.leadDays = parsed.data;
      envOverrides.leadDays = true;
    }
  }

  const envTrial = readEnvBoolean("NOTIFY_TRIAL_ENABLED");
  if (envTrial !== undefined) {
    resolved.rules.trialEnabled = envTrial;
    envOverrides.trialEnabled = true;
  }

  const envSendTime = readEnvString("NOTIFY_SEND_TIME");
  if (envSendTime !== undefined) {
    const parsed = normalizeSendTimeInput(envSendTime);
    if (parsed.ok) {
      resolved.rules.sendTime = parsed.data;
      envOverrides.sendTime = true;
    }
  }

  const envNtfyEnabled = readEnvBoolean("NOTIFY_NTFY_ENABLED");
  if (envNtfyEnabled !== undefined) {
    resolved.ntfy.enabled = envNtfyEnabled;
    envOverrides.ntfyEnabled = true;
  }

  const envNtfyUrl = readEnvString("NOTIFY_NTFY_URL");
  if (envNtfyUrl !== undefined) {
    const parsed = parseNtfyServerUrlSyntax(envNtfyUrl, DEFAULT_NTFY_SERVER_URL);
    if (parsed.ok) {
      resolved.ntfy.serverUrl = parsed.data.url;
      envOverrides.ntfyServerUrl = true;
    }
  }

  const envNtfyTopic = readEnvString("NOTIFY_NTFY_TOPIC");
  if (envNtfyTopic !== undefined) {
    resolved.ntfy.topic = envNtfyTopic;
    envOverrides.ntfyTopic = true;
  }

  const envNtfyToken = readEnvString("NOTIFY_NTFY_TOKEN");
  if (envNtfyToken !== undefined) {
    resolved.ntfy.token = envNtfyToken;
    envOverrides.ntfyToken = true;
  }

  const envTgEnabled = readEnvBoolean("NOTIFY_TELEGRAM_ENABLED");
  if (envTgEnabled !== undefined) {
    resolved.telegram.enabled = envTgEnabled;
    envOverrides.telegramEnabled = true;
  }

  const envTgToken = readEnvString("NOTIFY_TELEGRAM_BOT_TOKEN");
  if (envTgToken !== undefined) {
    resolved.telegram.botToken = envTgToken;
    envOverrides.telegramBotToken = true;
  }

  const envTgChatId = readEnvString("NOTIFY_TELEGRAM_CHAT_ID");
  if (envTgChatId !== undefined) {
    resolved.telegram.chatId = envTgChatId;
    envOverrides.telegramChatId = true;
  }

  const envEmailEnabled = readEnvBoolean("NOTIFY_EMAIL_ENABLED");
  if (envEmailEnabled !== undefined) {
    resolved.email.enabled = envEmailEnabled;
    envOverrides.emailEnabled = true;
  }

  const envSmtpHost = readEnvString("NOTIFY_SMTP_HOST");
  if (envSmtpHost !== undefined) {
    resolved.email.host = envSmtpHost;
    envOverrides.emailHost = true;
  }

  const envSmtpPort = readEnvPort("NOTIFY_SMTP_PORT");
  if (envSmtpPort !== undefined) {
    resolved.email.port = envSmtpPort;
    envOverrides.emailPort = true;
  }

  const envSmtpUser = readEnvString("NOTIFY_SMTP_USER");
  if (envSmtpUser !== undefined) {
    resolved.email.user = envSmtpUser;
    envOverrides.emailUser = true;
  }

  const envSmtpPass = readEnvString("NOTIFY_SMTP_PASS") ?? readEnvString("NOTIFY_SMTP_PASSWORD");
  if (envSmtpPass !== undefined) {
    resolved.email.password = envSmtpPass;
    envOverrides.emailPassword = true;
  }

  const envSmtpFrom = readEnvString("NOTIFY_SMTP_FROM");
  if (envSmtpFrom !== undefined) {
    resolved.email.from = envSmtpFrom;
    envOverrides.emailFrom = true;
  }

  const envSmtpTo = readEnvString("NOTIFY_SMTP_TO");
  if (envSmtpTo !== undefined) {
    resolved.email.to = envSmtpTo;
    envOverrides.emailTo = true;
  }

  return { settings: resolved, envOverrides };
}

export function getEffectiveNotifySettings(): {
  settings: NotifySettings;
  envOverrides: NotifyEnvOverrideMap;
  unreadableSecrets: UnreadableSecretFlags;
} {
  const stored = readStoredNotifySettingsWithState();
  const { settings, envOverrides } = applyEnvOverrides(stored.settings);
  return {
    settings,
    envOverrides,
    unreadableSecrets: {
      ntfyToken: stored.unreadableCiphertexts.ntfyToken !== null && !envOverrides.ntfyToken,
      telegramBotToken:
        stored.unreadableCiphertexts.telegramBotToken !== null && !envOverrides.telegramBotToken,
      emailPassword:
        stored.unreadableCiphertexts.emailPassword !== null && !envOverrides.emailPassword,
    },
  };
}

export function toPublicNotifySettings(
  effective: NotifySettings,
  envOverrides: NotifyEnvOverrideMap,
  unreadableSecrets?: UnreadableSecretFlags,
): PublicNotifySettings {
  const ntfyTokenConfigured = effective.ntfy.token.trim().length > 0;
  const ntfyTokenUnreadable = Boolean(unreadableSecrets?.ntfyToken) && !envOverrides.ntfyToken;
  const tgTokenConfigured = effective.telegram.botToken.trim().length > 0;
  const tgTokenUnreadable =
    Boolean(unreadableSecrets?.telegramBotToken) && !envOverrides.telegramBotToken;
  const emailPasswordConfigured = effective.email.password.trim().length > 0;
  const emailPasswordUnreadable =
    Boolean(unreadableSecrets?.emailPassword) && !envOverrides.emailPassword;

  return {
    rules: {
      leadDays: [...effective.rules.leadDays],
      trialEnabled: effective.rules.trialEnabled,
      sendTime: effective.rules.sendTime,
    },
    ntfy: {
      enabled: effective.ntfy.enabled,
      serverUrl: effective.ntfy.serverUrl,
      topic: effective.ntfy.topic,
      tokenConfigured: ntfyTokenConfigured,
      tokenUnreadable: ntfyTokenUnreadable,
      tokenDisplay: ntfyTokenConfigured ? "已设置" : ntfyTokenUnreadable ? "无法解密" : "未设置",
    },
    telegram: {
      enabled: effective.telegram.enabled,
      botTokenConfigured: tgTokenConfigured,
      botTokenUnreadable: tgTokenUnreadable,
      botTokenDisplay: tgTokenConfigured ? "已设置" : tgTokenUnreadable ? "无法解密" : "未设置",
      chatId: effective.telegram.chatId,
    },
    email: {
      enabled: effective.email.enabled,
      host: effective.email.host,
      port: effective.email.port,
      user: effective.email.user,
      passwordConfigured: emailPasswordConfigured,
      passwordUnreadable: emailPasswordUnreadable,
      passwordDisplay: emailPasswordConfigured
        ? "已设置"
        : emailPasswordUnreadable
          ? "无法解密"
          : "未设置",
      from: effective.email.from,
      to: effective.email.to,
    },
    schedulerDisabledByEnv: isNotifySchedulerDisabledByEnv(),
    timeZone: resolveConfiguredTimeZone(),
    envOverrides,
  };
}

export function getPublicNotifySettings(): PublicNotifySettings {
  const { settings: effective, envOverrides, unreadableSecrets } = getEffectiveNotifySettings();
  return toPublicNotifySettings(effective, envOverrides, unreadableSecrets);
}

export function validateChannelConfigForDelivery(
  channel: NotifyChannel,
  config: NotifySettings,
): ValidationResult<true> {
  if (channel === "ntfy") {
    const urlCheck = normalizeNtfyServerUrl(config.ntfy.serverUrl);
    if (!urlCheck.ok) return urlCheck;
    if (!config.ntfy.topic.trim()) {
      return { ok: false, error: "启用或测试 ntfy 推送前，请填写 Topic" };
    }
    if (/[\s/\\?#\0]/.test(config.ntfy.topic.trim())) {
      return { ok: false, error: "ntfy Topic 不能包含空格或 / ? # 等特殊字符" };
    }
    if (/[\r\n\0]/.test(config.ntfy.token)) {
      return { ok: false, error: "ntfy Token 不能包含换行或空字符" };
    }
    return { ok: true, data: true };
  }

  if (channel === "telegram") {
    const token = config.telegram.botToken.trim();
    if (!token) {
      return { ok: false, error: "启用或测试 Telegram 推送前，请填写 Bot Token" };
    }
    if (token.length > 256 || !TELEGRAM_BOT_TOKEN_RE.test(token)) {
      return { ok: false, error: "Telegram Bot Token 格式无效" };
    }
    if (!config.telegram.chatId.trim()) {
      return { ok: false, error: "启用或测试 Telegram 推送前，请填写 Chat ID" };
    }
    return { ok: true, data: true };
  }

  if (!config.email.host.trim()) {
    return { ok: false, error: "启用或测试邮件推送前，请填写 SMTP 主机" };
  }
  const smtpHostCheck = validateSmtpHostPolicy(config.email.host);
  if (!smtpHostCheck.ok) return smtpHostCheck;
  if (
    !Number.isSafeInteger(config.email.port) ||
    config.email.port < 1 ||
    config.email.port > 65535
  ) {
    return { ok: false, error: "SMTP 端口必须为 1 到 65535 之间的整数" };
  }
  if (!config.email.from.trim()) {
    return { ok: false, error: "启用或测试邮件推送前，请填写发件人邮箱" };
  }
  const fromCheck = validateEmailFromField(config.email.from);
  if (!fromCheck.ok) return fromCheck;
  if (!config.email.to.trim()) {
    return { ok: false, error: "启用或测试邮件推送前，请填写收件人邮箱" };
  }
  const toCheck = validateEmailToField(config.email.to);
  if (!toCheck.ok) return toCheck;

  return { ok: true, data: true };
}

function mergeSecretUpdate(
  current: string,
  incoming: unknown,
  clearFlag: unknown,
  label: string,
  isUnreadable = false,
): ValidationResult<string> {
  if (clearFlag === true) {
    return { ok: true, data: "" };
  }
  if (incoming === undefined) {
    return { ok: true, data: current };
  }
  if (typeof incoming !== "string") {
    return { ok: false, error: `${label}必须为文本` };
  }
  if (/[\r\n\0]/.test(incoming)) {
    return { ok: false, error: `${label}不能包含换行或空字符` };
  }
  const trimmed = incoming.trim();
  if (trimmed.length > 512) {
    return { ok: false, error: `${label}长度不能超过 512 个字符` };
  }
  if (isUnreadable && trimmed === "") {
    return { ok: true, data: current };
  }
  return { ok: true, data: trimmed };
}

export function mergeNotifySettingsPatch(
  existing: NotifySettings,
  rawPatch: unknown,
  options?: {
    validateEnabledChannels?: boolean;
    unreadableSecrets?: UnreadableSecretFlags;
  },
): ValidationResult<NotifySettings> {
  if (!isPlainRecord(rawPatch)) {
    return { ok: false, error: "请求体必须为 JSON 对象" };
  }
  const patch = rawPatch as NotifySettingsPatch & Record<string, unknown>;

  const next: NotifySettings = {
    rules: { ...existing.rules, leadDays: [...existing.rules.leadDays] },
    ntfy: { ...existing.ntfy },
    telegram: { ...existing.telegram },
    email: { ...existing.email },
  };

  if (patch.rules !== undefined) {
    if (!isPlainRecord(patch.rules)) {
      return { ok: false, error: "rules 字段格式无效" };
    }
    if (patch.rules.leadDays !== undefined) {
      const leadRes = parseLeadDaysInput(patch.rules.leadDays);
      if (!leadRes.ok) return leadRes;
      next.rules.leadDays = leadRes.data;
    }
    if (patch.rules.trialEnabled !== undefined) {
      if (typeof patch.rules.trialEnabled !== "boolean") {
        return { ok: false, error: "试用到期提醒开关必须为布尔值" };
      }
      next.rules.trialEnabled = patch.rules.trialEnabled;
    }
    if (patch.rules.sendTime !== undefined) {
      const timeRes = normalizeSendTimeInput(patch.rules.sendTime);
      if (!timeRes.ok) return timeRes;
      next.rules.sendTime = timeRes.data;
    }
  }

  if (patch.ntfy !== undefined) {
    if (!isPlainRecord(patch.ntfy)) {
      return { ok: false, error: "ntfy 字段格式无效" };
    }
    if (patch.ntfy.enabled !== undefined) {
      if (typeof patch.ntfy.enabled !== "boolean") {
        return { ok: false, error: "ntfy 启用开关必须为布尔值" };
      }
      next.ntfy.enabled = patch.ntfy.enabled;
    }
    if (patch.ntfy.serverUrl !== undefined) {
      if (typeof patch.ntfy.serverUrl !== "string") {
        return { ok: false, error: "ntfy 服务器地址须为文本" };
      }
      const urlRes = normalizeNtfyServerUrl(patch.ntfy.serverUrl);
      if (!urlRes.ok) return urlRes;
      next.ntfy.serverUrl = urlRes.data;
    }
    if (patch.ntfy.topic !== undefined) {
      if (typeof patch.ntfy.topic !== "string") {
        return { ok: false, error: "ntfy Topic 须为文本" };
      }
      const topicRes = validateSafeSingleLine(patch.ntfy.topic, "ntfy Topic", 128);
      if (!topicRes.ok) return topicRes;
      if (topicRes.data && /[\s/\\?#]/.test(topicRes.data)) {
        return { ok: false, error: "ntfy Topic 不能包含空格或 / ? # 等特殊字符" };
      }
      next.ntfy.topic = topicRes.data;
    }
    const tokenRes = mergeSecretUpdate(
      existing.ntfy.token,
      patch.ntfy.token,
      patch.ntfy.clearToken,
      "ntfy Token",
      Boolean(options?.unreadableSecrets?.ntfyToken),
    );
    if (!tokenRes.ok) return tokenRes;
    next.ntfy.token = tokenRes.data;
  }

  if (patch.telegram !== undefined) {
    if (!isPlainRecord(patch.telegram)) {
      return { ok: false, error: "telegram 字段格式无效" };
    }
    if (patch.telegram.enabled !== undefined) {
      if (typeof patch.telegram.enabled !== "boolean") {
        return { ok: false, error: "Telegram 启用开关必须为布尔值" };
      }
      next.telegram.enabled = patch.telegram.enabled;
    }
    const botTokenRes = mergeSecretUpdate(
      existing.telegram.botToken,
      patch.telegram.botToken,
      patch.telegram.clearBotToken,
      "Telegram Bot Token",
      Boolean(options?.unreadableSecrets?.telegramBotToken),
    );
    if (!botTokenRes.ok) return botTokenRes;
    if (
      botTokenRes.data &&
      (botTokenRes.data.length > 256 || !TELEGRAM_BOT_TOKEN_RE.test(botTokenRes.data))
    ) {
      return { ok: false, error: "Telegram Bot Token 格式无效" };
    }
    next.telegram.botToken = botTokenRes.data;

    if (patch.telegram.chatId !== undefined) {
      if (typeof patch.telegram.chatId !== "string") {
        return { ok: false, error: "Telegram Chat ID 须为文本" };
      }
      const chatRes = validateSafeSingleLine(patch.telegram.chatId, "Telegram Chat ID", 128);
      if (!chatRes.ok) return chatRes;
      next.telegram.chatId = chatRes.data;
    }
  }

  if (patch.email !== undefined) {
    if (!isPlainRecord(patch.email)) {
      return { ok: false, error: "email 字段格式无效" };
    }
    if (patch.email.enabled !== undefined) {
      if (typeof patch.email.enabled !== "boolean") {
        return { ok: false, error: "邮件启用开关必须为布尔值" };
      }
      next.email.enabled = patch.email.enabled;
    }
    if (patch.email.host !== undefined) {
      if (typeof patch.email.host !== "string") {
        return { ok: false, error: "SMTP 主机须为文本" };
      }
      const hostRes = validateSmtpHostPolicy(patch.email.host);
      if (!hostRes.ok) return hostRes;
      next.email.host = hostRes.data;
    }
    if (patch.email.port !== undefined) {
      const rawPort = patch.email.port;
      let parsedPort: number | null = null;
      if (typeof rawPort === "number" && Number.isSafeInteger(rawPort)) {
        parsedPort = rawPort;
      } else if (typeof rawPort === "string" && /^\d+$/.test(rawPort.trim())) {
        parsedPort = Number(rawPort.trim());
      }
      if (parsedPort === null || !Number.isSafeInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return { ok: false, error: "SMTP 端口必须为 1 到 65535 之间的整数" };
      }
      next.email.port = parsedPort;
    }
    if (patch.email.user !== undefined) {
      if (typeof patch.email.user !== "string") {
        return { ok: false, error: "SMTP 用户名须为文本" };
      }
      const userRes = validateSafeSingleLine(patch.email.user, "SMTP 用户名", 255);
      if (!userRes.ok) return userRes;
      next.email.user = userRes.data;
    }
    const passRes = mergeSecretUpdate(
      existing.email.password,
      patch.email.password,
      patch.email.clearPassword,
      "SMTP 密码",
      Boolean(options?.unreadableSecrets?.emailPassword),
    );
    if (!passRes.ok) return passRes;
    next.email.password = passRes.data;

    if (patch.email.from !== undefined) {
      if (typeof patch.email.from !== "string") {
        return { ok: false, error: "发件人邮箱须为文本" };
      }
      const fromRes = validateEmailFromField(patch.email.from);
      if (!fromRes.ok) return fromRes;
      next.email.from = fromRes.data;
    }
    if (patch.email.to !== undefined) {
      if (typeof patch.email.to !== "string") {
        return { ok: false, error: "收件人邮箱须为文本" };
      }
      const toRes = validateEmailToField(patch.email.to);
      if (!toRes.ok) return toRes;
      next.email.to = toRes.data;
    }
  }

  // Test sends and saved changes must not forward existing credentials to a new server.
  const before = applyEnvOverrides(existing).settings;
  const { settings: effectiveAfterPatch, envOverrides } = applyEnvOverrides(next);
  const hasNtfyCredential =
    Boolean(before.ntfy.token) ||
    (Boolean(options?.unreadableSecrets?.ntfyToken) && !envOverrides.ntfyToken);
  if (
    before.ntfy.serverUrl !== effectiveAfterPatch.ntfy.serverUrl &&
    hasNtfyCredential &&
    (envOverrides.ntfyToken || (!patch.ntfy?.token?.trim() && patch.ntfy?.clearToken !== true))
  ) {
    return {
      ok: false,
      error: "更换 ntfy 地址时请重新填写或清除 Token，环境变量配置请同时设置 NOTIFY_NTFY_URL",
    };
  }
  const hasEmailCredential =
    Boolean(before.email.password) ||
    (Boolean(options?.unreadableSecrets?.emailPassword) && !envOverrides.emailPassword);
  if (
    (before.email.host !== effectiveAfterPatch.email.host ||
      before.email.port !== effectiveAfterPatch.email.port) &&
    hasEmailCredential &&
    (envOverrides.emailPassword ||
      (!patch.email?.password?.trim() && patch.email?.clearPassword !== true))
  ) {
    return {
      ok: false,
      error: "更换 SMTP 主机或端口时请重新填写或清除密码，环境变量配置请同时设置主机和端口",
    };
  }

  if (options?.validateEnabledChannels !== false) {
    // Validate enabled channels using effective env-overridden config so env-configured
    // fields satisfy required checks while disabled channels can remain incomplete.
    const channels: NotifyChannel[] = ["ntfy", "telegram", "email"];
    for (const ch of channels) {
      if (effectiveAfterPatch[ch].enabled) {
        const tgBotStillUnreadable =
          ch === "telegram" &&
          Boolean(options?.unreadableSecrets?.telegramBotToken) &&
          !envOverrides.telegramBotToken &&
          patch.telegram?.clearBotToken !== true &&
          !patch.telegram?.botToken?.trim();

        if (tgBotStillUnreadable) {
          if (!existing.telegram.enabled) {
            return {
              ok: false,
              error: "Telegram Bot Token 无法解密（密钥文件丢失），请重新填写 Bot Token",
            };
          }
          if (!effectiveAfterPatch.telegram.chatId.trim()) {
            return {
              ok: false,
              error: "启用或测试 Telegram 推送前，请填写 Chat ID",
            };
          }
          continue;
        }

        const check = validateChannelConfigForDelivery(ch, effectiveAfterPatch);
        if (!check.ok) {
          return check;
        }
      }
    }
  }

  return { ok: true, data: next };
}

function resolveSecretValueForSave(
  field: string,
  nextPlaintext: string,
  preservedCiphertext: string | null | undefined,
  cleared: boolean | undefined,
): string {
  if (nextPlaintext) {
    return sealSecret(field, nextPlaintext);
  }
  if (!cleared && preservedCiphertext) {
    return preservedCiphertext;
  }
  return "";
}

export function saveStoredNotifySettings(
  next: NotifySettings,
  now: Date = new Date(),
  options?: {
    preserveCiphertexts?: Partial<UnreadableSecretCiphertexts>;
    clearFlags?: {
      ntfyToken?: boolean;
      telegramBotToken?: boolean;
      emailPassword?: boolean;
    };
  },
): void {
  const db = getDb();
  const updatedAt = now.toISOString();
  const entries: Array<[string, string]> = [
    [SETTING_KEYS.leadDays, next.rules.leadDays.join(",")],
    [SETTING_KEYS.trialEnabled, String(next.rules.trialEnabled)],
    [SETTING_KEYS.sendTime, next.rules.sendTime],
    [SETTING_KEYS.ntfyEnabled, String(next.ntfy.enabled)],
    [SETTING_KEYS.ntfyServerUrl, next.ntfy.serverUrl],
    [SETTING_KEYS.ntfyTopic, next.ntfy.topic],
    [
      SETTING_KEYS.ntfyToken,
      resolveSecretValueForSave(
        SETTING_KEYS.ntfyToken,
        next.ntfy.token,
        options?.preserveCiphertexts?.ntfyToken,
        options?.clearFlags?.ntfyToken,
      ),
    ],
    [SETTING_KEYS.telegramEnabled, String(next.telegram.enabled)],
    [
      SETTING_KEYS.telegramBotToken,
      resolveSecretValueForSave(
        SETTING_KEYS.telegramBotToken,
        next.telegram.botToken,
        options?.preserveCiphertexts?.telegramBotToken,
        options?.clearFlags?.telegramBotToken,
      ),
    ],
    [SETTING_KEYS.telegramChatId, next.telegram.chatId],
    [SETTING_KEYS.emailEnabled, String(next.email.enabled)],
    [SETTING_KEYS.emailHost, next.email.host],
    [SETTING_KEYS.emailPort, String(next.email.port)],
    [SETTING_KEYS.emailUser, next.email.user],
    [
      SETTING_KEYS.emailPassword,
      resolveSecretValueForSave(
        SETTING_KEYS.emailPassword,
        next.email.password,
        options?.preserveCiphertexts?.emailPassword,
        options?.clearFlags?.emailPassword,
      ),
    ],
    [SETTING_KEYS.emailFrom, next.email.from],
    [SETTING_KEYS.emailTo, next.email.to],
  ];

  db.transaction((tx) => {
    for (const [key, value] of entries) {
      tx.insert(settings)
        .values({ key, value, updatedAt })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value, updatedAt },
        })
        .run();
    }
  });
}

export function updateNotifySettings(
  rawPatch: unknown,
  now: Date = new Date(),
): ValidationResult<PublicNotifySettings> {
  const storedState = readStoredNotifySettingsWithState();
  const merged = mergeNotifySettingsPatch(storedState.settings, rawPatch, {
    validateEnabledChannels: true,
    unreadableSecrets: {
      ntfyToken: storedState.unreadableCiphertexts.ntfyToken !== null,
      telegramBotToken: storedState.unreadableCiphertexts.telegramBotToken !== null,
      emailPassword: storedState.unreadableCiphertexts.emailPassword !== null,
    },
  });
  if (!merged.ok) {
    return merged;
  }
  const patch = rawPatch as NotifySettingsPatch;
  saveStoredNotifySettings(merged.data, now, {
    preserveCiphertexts: storedState.unreadableCiphertexts,
    clearFlags: {
      ntfyToken: patch.ntfy?.clearToken === true,
      telegramBotToken: patch.telegram?.clearBotToken === true,
      emailPassword: patch.email?.clearPassword === true,
    },
  });
  return { ok: true, data: getPublicNotifySettings() };
}

export type ChannelConfigsSnapshot = {
  ntfy: NtfyConfig;
  telegram: TelegramConfig;
  email: EmailConfig;
};
