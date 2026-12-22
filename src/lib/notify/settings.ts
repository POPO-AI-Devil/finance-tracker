import { openSecret, sealSecret } from "./secrets";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";
import type { ValidationResult } from "@/lib/validation";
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

const ALL_SETTING_KEYS = Object.values(SETTING_KEYS);

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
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
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, data: DEFAULT_NTFY_SERVER_URL };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { ok: false, error: "ntfy 服务器地址不能包含换行符" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "ntfy 服务器地址格式无效，须为 http(s) URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "ntfy 服务器地址仅支持 http 或 https 协议" };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, error: "ntfy 服务器地址不应包含账号信息、查询参数或锚点" };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return {
    ok: true,
    data: `${parsed.origin}${cleanPath}`,
  };
}

function validateSafeSingleLine(
  value: string,
  label: string,
  maxLength = 256,
): ValidationResult<string> {
  if (/[\r\n]/.test(value)) {
    return { ok: false, error: `${label}不能包含换行符` };
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label}长度不能超过 ${maxLength} 个字符` };
  }
  return { ok: true, data: trimmed };
}

function validateAddressField(value: string, label: string): ValidationResult<string> {
  const lineCheck = validateSafeSingleLine(value, label, 320);
  if (!lineCheck.ok) return lineCheck;
  const trimmed = lineCheck.data;
  if (!trimmed) return { ok: true, data: "" };
  const parts = trimmed.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.some((p) => !p.includes("@"))) {
    return { ok: false, error: `${label}格式无效，请填写有效的邮箱地址` };
  }
  return { ok: true, data: trimmed };
}

export function isNotifySchedulerDisabledByEnv(): boolean {
  return readEnvBoolean("NOTIFY_ENABLED") === false;
}

export function readStoredNotifySettings(): NotifySettings {
  const db = getDb();
  const rows = db
    .select()
    .from(settings)
    .where(inArray(settings.key, ALL_SETTING_KEYS))
    .all();
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const serverUrlRes = normalizeNtfyServerUrl(
    map.get(SETTING_KEYS.ntfyServerUrl) ?? DEFAULT_NTFY_SERVER_URL,
  );

  return {
    rules: {
      leadDays: parseDbLeadDays(map.get(SETTING_KEYS.leadDays)),
      trialEnabled: parseDbBoolean(map.get(SETTING_KEYS.trialEnabled), DEFAULT_TRIAL_ENABLED),
      sendTime: parseDbSendTime(map.get(SETTING_KEYS.sendTime)),
    },
    ntfy: {
      enabled: parseDbBoolean(map.get(SETTING_KEYS.ntfyEnabled), false),
      serverUrl: serverUrlRes.ok ? serverUrlRes.data : DEFAULT_NTFY_SERVER_URL,
      topic: map.get(SETTING_KEYS.ntfyTopic) ?? "",
      token: openSecret(SETTING_KEYS.ntfyToken, map.get(SETTING_KEYS.ntfyToken)),
    },
    telegram: {
      enabled: parseDbBoolean(map.get(SETTING_KEYS.telegramEnabled), false),
      botToken: openSecret(SETTING_KEYS.telegramBotToken, map.get(SETTING_KEYS.telegramBotToken)),
      chatId: map.get(SETTING_KEYS.telegramChatId) ?? "",
    },
    email: {
      enabled: parseDbBoolean(map.get(SETTING_KEYS.emailEnabled), false),
      host: map.get(SETTING_KEYS.emailHost) ?? "",
      port: parseDbPort(map.get(SETTING_KEYS.emailPort), DEFAULT_SMTP_PORT),
      user: map.get(SETTING_KEYS.emailUser) ?? "",
      password: openSecret(SETTING_KEYS.emailPassword, map.get(SETTING_KEYS.emailPassword)),
      from: map.get(SETTING_KEYS.emailFrom) ?? "",
      to: map.get(SETTING_KEYS.emailTo) ?? "",
    },
  };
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
    const parsed = normalizeNtfyServerUrl(envNtfyUrl);
    if (parsed.ok) {
      resolved.ntfy.serverUrl = parsed.data;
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
} {
  return applyEnvOverrides(readStoredNotifySettings());
}

export function toPublicNotifySettings(
  effective: NotifySettings,
  envOverrides: NotifyEnvOverrideMap,
): PublicNotifySettings {
  const ntfyTokenConfigured = effective.ntfy.token.trim().length > 0;
  const tgTokenConfigured = effective.telegram.botToken.trim().length > 0;
  const emailPasswordConfigured = effective.email.password.trim().length > 0;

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
      tokenDisplay: ntfyTokenConfigured ? "已设置" : "未设置",
    },
    telegram: {
      enabled: effective.telegram.enabled,
      botTokenConfigured: tgTokenConfigured,
      botTokenDisplay: tgTokenConfigured ? "已设置" : "未设置",
      chatId: effective.telegram.chatId,
    },
    email: {
      enabled: effective.email.enabled,
      host: effective.email.host,
      port: effective.email.port,
      user: effective.email.user,
      passwordConfigured: emailPasswordConfigured,
      passwordDisplay: emailPasswordConfigured ? "已设置" : "未设置",
      from: effective.email.from,
      to: effective.email.to,
    },
    schedulerDisabledByEnv: isNotifySchedulerDisabledByEnv(),
    timeZone: resolveConfiguredTimeZone(),
    envOverrides,
  };
}

export function getPublicNotifySettings(): PublicNotifySettings {
  const { settings: effective, envOverrides } = getEffectiveNotifySettings();
  return toPublicNotifySettings(effective, envOverrides);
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
    if (/[\s/\\?#]/.test(config.ntfy.topic.trim())) {
      return { ok: false, error: "ntfy Topic 不能包含空格或 / ? # 等特殊字符" };
    }
    if (/[\r\n]/.test(config.ntfy.token)) {
      return { ok: false, error: "ntfy Token 不能包含换行符" };
    }
    return { ok: true, data: true };
  }

  if (channel === "telegram") {
    const token = config.telegram.botToken.trim();
    if (!token) {
      return { ok: false, error: "启用或测试 Telegram 推送前，请填写 Bot Token" };
    }
    if (/[\s/\\?#]/.test(token)) {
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
  const fromCheck = validateAddressField(config.email.from, "发件人");
  if (!fromCheck.ok) return fromCheck;
  if (!config.email.to.trim()) {
    return { ok: false, error: "启用或测试邮件推送前，请填写收件人邮箱" };
  }
  const toCheck = validateAddressField(config.email.to, "收件人");
  if (!toCheck.ok) return toCheck;

  return { ok: true, data: true };
}

function mergeSecretUpdate(
  current: string,
  incoming: unknown,
  clearFlag: unknown,
  label: string,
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
  if (/[\r\n]/.test(incoming)) {
    return { ok: false, error: `${label}不能包含换行符` };
  }
  return { ok: true, data: incoming.trim() };
}

export function mergeNotifySettingsPatch(
  existing: NotifySettings,
  rawPatch: unknown,
  options?: { validateEnabledChannels?: boolean },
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
    );
    if (!botTokenRes.ok) return botTokenRes;
    if (botTokenRes.data && /[\s/\\?#]/.test(botTokenRes.data)) {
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
      const hostRes = validateSafeSingleLine(patch.email.host, "SMTP 主机", 255);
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
    );
    if (!passRes.ok) return passRes;
    next.email.password = passRes.data;

    if (patch.email.from !== undefined) {
      if (typeof patch.email.from !== "string") {
        return { ok: false, error: "发件人邮箱须为文本" };
      }
      const fromRes = validateAddressField(patch.email.from, "发件人");
      if (!fromRes.ok) return fromRes;
      next.email.from = fromRes.data;
    }
    if (patch.email.to !== undefined) {
      if (typeof patch.email.to !== "string") {
        return { ok: false, error: "收件人邮箱须为文本" };
      }
      const toRes = validateAddressField(patch.email.to, "收件人");
      if (!toRes.ok) return toRes;
      next.email.to = toRes.data;
    }
  }

  // Test sends and saved changes must not forward existing credentials to a new server.
  const before = applyEnvOverrides(existing).settings;
  const { settings: effectiveAfterPatch, envOverrides } = applyEnvOverrides(next);
  if (before.ntfy.serverUrl !== effectiveAfterPatch.ntfy.serverUrl &&
      before.ntfy.token && (envOverrides.ntfyToken || !patch.ntfy?.token && patch.ntfy?.clearToken !== true)) {
    return { ok: false, error: "更换 ntfy 地址时请重新填写或清除 Token，环境变量配置请同时设置 NOTIFY_NTFY_URL" };
  }
  if ((before.email.host !== effectiveAfterPatch.email.host ||
       before.email.port !== effectiveAfterPatch.email.port) &&
      before.email.password && (envOverrides.emailPassword || !patch.email?.password && patch.email?.clearPassword !== true)) {
    return { ok: false, error: "更换 SMTP 主机或端口时请重新填写或清除密码，环境变量配置请同时设置主机和端口" };
  }

  if (options?.validateEnabledChannels !== false) {
    // Validate enabled channels using effective env-overridden config so env-configured
    // fields satisfy required checks while disabled channels can remain incomplete.

    const channels: NotifyChannel[] = ["ntfy", "telegram", "email"];
    for (const ch of channels) {
      if (effectiveAfterPatch[ch].enabled) {
        const check = validateChannelConfigForDelivery(ch, effectiveAfterPatch);
        if (!check.ok) {
          return check;
        }
      }
    }
  }

  return { ok: true, data: next };
}

export function saveStoredNotifySettings(next: NotifySettings, now: Date = new Date()): void {
  const db = getDb();
  const updatedAt = now.toISOString();
  const entries: Array<[string, string]> = [
    [SETTING_KEYS.leadDays, next.rules.leadDays.join(",")],
    [SETTING_KEYS.trialEnabled, String(next.rules.trialEnabled)],
    [SETTING_KEYS.sendTime, next.rules.sendTime],
    [SETTING_KEYS.ntfyEnabled, String(next.ntfy.enabled)],
    [SETTING_KEYS.ntfyServerUrl, next.ntfy.serverUrl],
    [SETTING_KEYS.ntfyTopic, next.ntfy.topic],
    [SETTING_KEYS.ntfyToken, sealSecret(SETTING_KEYS.ntfyToken, next.ntfy.token)],
    [SETTING_KEYS.telegramEnabled, String(next.telegram.enabled)],
    [SETTING_KEYS.telegramBotToken, sealSecret(SETTING_KEYS.telegramBotToken, next.telegram.botToken)],
    [SETTING_KEYS.telegramChatId, next.telegram.chatId],
    [SETTING_KEYS.emailEnabled, String(next.email.enabled)],
    [SETTING_KEYS.emailHost, next.email.host],
    [SETTING_KEYS.emailPort, String(next.email.port)],
    [SETTING_KEYS.emailUser, next.email.user],
    [SETTING_KEYS.emailPassword, sealSecret(SETTING_KEYS.emailPassword, next.email.password)],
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
  const existing = readStoredNotifySettings();
  const merged = mergeNotifySettingsPatch(existing, rawPatch, {
    validateEnabledChannels: true,
  });
  if (!merged.ok) {
    return merged;
  }
  saveStoredNotifySettings(merged.data, now);
  return { ok: true, data: getPublicNotifySettings() };
}

export type ChannelConfigsSnapshot = {
  ntfy: NtfyConfig;
  telegram: TelegramConfig;
  email: EmailConfig;
};
