import net from "node:net";
import nodemailer, { type Transporter } from "nodemailer";
import {
  NotifyNetworkGuardError,
  createPinnedSmtpGetSocket,
  isLoopbackHostname,
  isSmtpInsecureAllowed,
  pinnedFetch,
  resolveAndValidateHttpTarget,
  resolveAndValidateSmtpTarget,
  type LookupAllFn,
  type ResolvedIpAddress,
} from "./network-guard";
import { validateChannelConfigForDelivery } from "./settings";
import type {
  EmailConfig,
  FormattedNotificationMessage,
  NotifyChannel,
  NotifySettings,
  NtfyConfig,
  TelegramConfig,
} from "./types";

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_NOTIFY_RESPONSE_BYTES = 16 * 1024; // 16 KB
const MAX_TELEGRAM_ERROR_DETAIL_LEN = 120;

export type FetchLike = typeof fetch;
export type SmtpTransportFactory = (
  options: Parameters<typeof nodemailer.createTransport>[0],
) => Pick<Transporter, "sendMail">;

export interface ChannelDeliveryDeps {
  fetchImpl?: FetchLike;
  createSmtpTransport?: SmtpTransportFactory;
  lookup?: LookupAllFn;
  timeoutMs?: number;
}

export type ChannelSendOutcome =
  | { ok: true }
  | { ok: false; error: string; policyBlocked?: boolean };

export function redactSecrets(message: string, secrets: string[]): string {
  let sanitized = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 3) {
      sanitized = sanitized.split(secret).join("***");
    }
    const trimmed = secret.trim();
    if (trimmed && trimmed.length >= 3) {
      sanitized = sanitized
        .split(trimmed)
        .join("***")
        .split(encodeURIComponent(trimmed))
        .join("***");
    }
  }
  sanitized = sanitized
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer ***")
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, "Basic ***")
    .replace(/\/bot\d+:[A-Za-z0-9_-]+/g, "/bot***");
  return sanitized;
}

export async function readResponseTextWithLimit(
  res: Response,
  maxBytes: number = MAX_NOTIFY_RESPONSE_BYTES,
): Promise<{ text: string; truncated: boolean }> {
  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await res.body?.cancel().catch(() => undefined);
      return { text: "", truncated: true };
    }
  }

  if (!res.body) {
    return { text: "", truncated: false };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (totalBytes + value.byteLength > maxBytes) {
        const remaining = maxBytes - totalBytes;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          totalBytes += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const text =
    totalBytes > 0
      ? new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks, totalBytes))
      : "";
  return { text, truncated };
}

function sanitizeTelegramDescription(raw: string, secrets: string[]): string {
  const collapsed = redactSecrets(raw.replace(/[\r\n\t\0]+/g, " ").trim(), secrets);
  if (!collapsed) return "";
  return collapsed.length > MAX_TELEGRAM_ERROR_DETAIL_LEN
    ? `${collapsed.slice(0, MAX_TELEGRAM_ERROR_DETAIL_LEN)}...`
    : collapsed;
}

function extractErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const direct = (err as { code?: unknown }).code;
  if (typeof direct === "string") return direct;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string") return causeCode;
  }
  return undefined;
}

function sanitizeDeliveryError(
  err: unknown,
  channelLabel: string,
  secrets: string[],
): { error: string; policyBlocked?: boolean } {
  if (err instanceof NotifyNetworkGuardError) {
    return {
      error: redactSecrets(err.message, secrets),
      policyBlocked: true,
    };
  }

  const code = extractErrorCode(err);
  const name = err instanceof Error ? err.name : "";
  const rawMessage = err instanceof Error ? err.message : "";
  const responseCode =
    err && typeof err === "object" ? (err as { responseCode?: unknown }).responseCode : undefined;

  if (code === "ERR_REDIRECT_BLOCKED" || /redirect/i.test(rawMessage)) {
    return { error: `${channelLabel} 拒绝跟随重定向响应` };
  }
  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    code === "ETIMEDOUT" ||
    code === "ESOCKETTIMEDOUT"
  ) {
    return { error: `${channelLabel} 请求超时，请检查目标服务是否可达` };
  }
  if (code === "ECONNREFUSED") {
    return { error: `${channelLabel} 连接被拒绝，请检查服务地址与端口` };
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_FAIL") {
    return { error: `${channelLabel} 域名解析失败，请检查服务器地址` };
  }
  if (
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    code === "ENETDOWN"
  ) {
    return { error: `${channelLabel} 网络连接中断或目标不可达` };
  }
  if (code === "EAUTH" || responseCode === 535 || responseCode === 534) {
    return { error: `${channelLabel} 认证失败，请检查用户名和密码` };
  }
  if (
    code === "ETLS" ||
    (typeof code === "string" &&
      (code.startsWith("ERR_TLS_") || code.startsWith("ERR_SSL_") || code.includes("CERT"))) ||
    /starttls|tls|certificate/i.test(rawMessage)
  ) {
    return { error: `${channelLabel} TLS/STARTTLS 安全连接失败` };
  }

  console.error(
    `[notify] ${channelLabel} 发送失败:`,
    redactSecrets(rawMessage || "unknown error", secrets),
  );
  return { error: `${channelLabel} 发送失败，请检查配置或服务状态` };
}

export function buildNtfyRequest(
  config: NtfyConfig,
  message: FormattedNotificationMessage,
): { url: string; init: RequestInit } {
  const baseUrl = config.serverUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
  };
  if (config.token.trim()) {
    headers.Authorization = `Bearer ${config.token.trim()}`;
  }
  return {
    url: baseUrl,
    init: {
      method: "POST",
      headers,
      body: JSON.stringify({
        topic: config.topic.trim(),
        title: message.title,
        message: message.text,
        tags: ["credit_card"],
      }),
    },
  };
}

export function buildTelegramRequest(
  config: TelegramConfig,
  message: FormattedNotificationMessage,
): { url: string; init: RequestInit } {
  const botToken = config.botToken.trim();
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  return {
    url,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        chat_id: config.chatId.trim(),
        text: message.text,
        disable_web_page_preview: true,
      }),
    },
  };
}

export function buildSmtpTransportOptions(
  config: EmailConfig,
  options?: {
    pinnedAddresses?: ResolvedIpAddress[];
    allLoopback?: boolean;
    env?: Record<string, string | undefined>;
  },
) {
  const trimmedHost = config.host.trim();
  const bareHost =
    trimmedHost.startsWith("[") && trimmedHost.endsWith("]")
      ? trimmedHost.slice(1, -1)
      : trimmedHost;
  const hasAuth = Boolean(config.user.trim());
  const isLoopback = options?.allLoopback ?? isLoopbackHostname(bareHost);
  const requireTLS =
    config.port === 587 && !isLoopback && !isSmtpInsecureAllowed(options?.env);

  return {
    host: bareHost,
    port: config.port,
    secure: config.port === 465,
    ...(requireTLS ? { requireTLS: true } : {}),
    ...(hasAuth
      ? {
          auth: {
            user: config.user.trim(),
            pass: config.password,
          },
        }
      : {}),
    ...(options?.pinnedAddresses
      ? {
          getSocket: createPinnedSmtpGetSocket(options.pinnedAddresses, bareHost),
          ...(net.isIP(bareHost) === 0 ? { servername: bareHost } : {}),
        }
      : {}),
    connectionTimeout: DEFAULT_REQUEST_TIMEOUT_MS,
    greetingTimeout: DEFAULT_REQUEST_TIMEOUT_MS,
    socketTimeout: 15_000,
  };
}

export function buildEmailMailOptions(
  config: EmailConfig,
  message: FormattedNotificationMessage,
) {
  return {
    from: config.from.trim(),
    to: config.to.trim(),
    subject: message.title,
    text: message.text,
  };
}

export async function sendNtfyNotification(
  config: NtfyConfig,
  message: FormattedNotificationMessage,
  deps: ChannelDeliveryDeps = {},
): Promise<ChannelSendOutcome> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const { url, init } = buildNtfyRequest(config, message);
  const secrets = [config.token];

  try {
    const target = await resolveAndValidateHttpTarget(url, {
      enforceNtfyHttpPolicy: true,
      lookup: deps.lookup,
    });

    const requestInit: RequestInit = {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    };

    const res = deps.fetchImpl
      ? await deps.fetchImpl(target.url, requestInit)
      : await pinnedFetch(target.url, requestInit, target.addresses);

    if (!res.ok) {
      const { truncated } = await readResponseTextWithLimit(res, MAX_NOTIFY_RESPONSE_BYTES);
      if (truncated) {
        return {
          ok: false,
          error: `ntfy 请求失败（HTTP ${res.status}，响应体超过 16 KB 上限）`,
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          error: `ntfy 请求失败（HTTP ${res.status}，鉴权失败或无权限）`,
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          error: "ntfy 请求失败（HTTP 429，请求过于频繁）",
        };
      }
      return {
        ok: false,
        error: `ntfy 请求失败（HTTP ${res.status}）`,
      };
    }

    await res.body?.cancel().catch(() => undefined);
    return { ok: true };
  } catch (err) {
    const sanitized = sanitizeDeliveryError(err, "ntfy", secrets);
    return { ok: false, ...sanitized };
  }
}

export async function sendTelegramNotification(
  config: TelegramConfig,
  message: FormattedNotificationMessage,
  deps: ChannelDeliveryDeps = {},
): Promise<ChannelSendOutcome> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const { url, init } = buildTelegramRequest(config, message);
  const secrets = [config.botToken];

  try {
    const target = await resolveAndValidateHttpTarget(url, {
      enforceNtfyHttpPolicy: false,
      lookup: deps.lookup,
    });

    const requestInit: RequestInit = {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    };

    const res = deps.fetchImpl
      ? await deps.fetchImpl(target.url, requestInit)
      : await pinnedFetch(target.url, requestInit, target.addresses);

    const { text, truncated } = await readResponseTextWithLimit(res, MAX_NOTIFY_RESPONSE_BYTES);
    if (truncated) {
      return {
        ok: false,
        error: "Telegram 请求失败（响应体超过 16 KB 上限）",
      };
    }

    let parsed: { ok?: boolean; description?: unknown } | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as { ok?: boolean; description?: unknown };
      } catch {
        parsed = null;
      }
    }

    if (!res.ok || parsed?.ok !== true) {
      const detail =
        typeof parsed?.description === "string"
          ? sanitizeTelegramDescription(parsed.description, secrets)
          : "";
      return {
        ok: false,
        error: redactSecrets(
          `Telegram 请求失败（HTTP ${res.status}）${detail ? `: ${detail}` : ""}`,
          secrets,
        ),
      };
    }
    return { ok: true };
  } catch (err) {
    const sanitized = sanitizeDeliveryError(err, "Telegram", secrets);
    return { ok: false, ...sanitized };
  }
}

export async function sendEmailNotification(
  config: EmailConfig,
  message: FormattedNotificationMessage,
  deps: ChannelDeliveryDeps = {},
): Promise<ChannelSendOutcome> {
  const secrets = [
    config.password,
    config.password ? Buffer.from(config.password, "utf8").toString("base64") : "",
    config.user && config.password
      ? Buffer.from(`${config.user}:${config.password}`, "utf8").toString("base64")
      : "",
  ];

  try {
    const target = await resolveAndValidateSmtpTarget(config.host, {
      lookup: deps.lookup,
    });

    const transportOptions = buildSmtpTransportOptions(config, {
      pinnedAddresses: deps.createSmtpTransport ? undefined : target.addresses,
      allLoopback: target.allLoopback,
    });

    const createTransport: SmtpTransportFactory =
      deps.createSmtpTransport ?? ((opts) => nodemailer.createTransport(opts));

    const transporter = createTransport(transportOptions);
    await transporter.sendMail(buildEmailMailOptions(config, message));
    return { ok: true };
  } catch (err) {
    const sanitized = sanitizeDeliveryError(err, "邮件", secrets);
    return { ok: false, ...sanitized };
  }
}

export async function sendToChannel(
  channel: NotifyChannel,
  settings: NotifySettings,
  message: FormattedNotificationMessage,
  deps: ChannelDeliveryDeps = {},
): Promise<ChannelSendOutcome> {
  const valid = validateChannelConfigForDelivery(channel, settings);
  if (!valid.ok) {
    return { ok: false, error: valid.error, policyBlocked: true };
  }

  switch (channel) {
    case "ntfy":
      return sendNtfyNotification(settings.ntfy, message, deps);
    case "telegram":
      return sendTelegramNotification(settings.telegram, message, deps);
    case "email":
      return sendEmailNotification(settings.email, message, deps);
  }
}
