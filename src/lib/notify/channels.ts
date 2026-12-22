import nodemailer, { type Transporter } from "nodemailer";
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

export type FetchLike = typeof fetch;
export type SmtpTransportFactory = (
  options: Parameters<typeof nodemailer.createTransport>[0],
) => Pick<Transporter, "sendMail">;

export interface ChannelDeliveryDeps {
  fetchImpl?: FetchLike;
  createSmtpTransport?: SmtpTransportFactory;
  timeoutMs?: number;
}

export type ChannelSendOutcome =
  | { ok: true }
  | { ok: false; error: string };

export function redactSecrets(message: string, secrets: string[]): string {
  let sanitized = message;
  for (const secret of secrets) {
    const trimmed = secret.trim();
    if (trimmed) {
      sanitized = sanitized.split(trimmed).join("***").split(encodeURIComponent(trimmed)).join("***");
    }
  }
  return sanitized;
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

export function buildSmtpTransportOptions(config: EmailConfig) {
  const hasAuth = Boolean(config.user.trim());
  return {
    host: config.host.trim(),
    port: config.port,
    secure: config.port === 465,
    ...(hasAuth
      ? {
          auth: {
            user: config.user.trim(),
            pass: config.password,
          },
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
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const { url, init } = buildNtfyRequest(config, message);

  try {
    const res = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      const detail = errBody.trim() ? `: ${errBody.trim().slice(0, 200)}` : "";
      return {
        ok: false,
        error: redactSecrets(`ntfy 请求失败（HTTP ${res.status}）${detail}`, [config.token]),
      };
    }
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : "ntfy 网络请求失败";
    return {
      ok: false,
      error: redactSecrets(raw, [config.token]),
    };
  }
}

export async function sendTelegramNotification(
  config: TelegramConfig,
  message: FormattedNotificationMessage,
  deps: ChannelDeliveryDeps = {},
): Promise<ChannelSendOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const { url, init } = buildTelegramRequest(config, message);

  try {
    const res = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text().catch(() => "");
    let parsed: { ok?: boolean; description?: string } | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as { ok?: boolean; description?: string };
      } catch {
        parsed = null;
      }
    }
    if (!res.ok || parsed?.ok !== true) {
      const detail = parsed?.description ?? text.trim().slice(0, 200);
      return {
        ok: false,
        error: redactSecrets(
          `Telegram 请求失败（HTTP ${res.status}）${detail ? `: ${detail}` : ""}`,
          [config.botToken],
        ),
      };
    }
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : "Telegram 网络请求失败";
    return {
      ok: false,
      error: redactSecrets(raw, [config.botToken]),
    };
  }
}

export async function sendEmailNotification(
  config: EmailConfig,
  message: FormattedNotificationMessage,
  deps: ChannelDeliveryDeps = {},
): Promise<ChannelSendOutcome> {
  const createTransport: SmtpTransportFactory =
    deps.createSmtpTransport ?? ((opts) => nodemailer.createTransport(opts));

  try {
    const transporter = createTransport(buildSmtpTransportOptions(config));
    await transporter.sendMail(buildEmailMailOptions(config, message));
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : "邮件发送失败";
    return {
      ok: false,
      error: redactSecrets(raw, [config.password]),
    };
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
    return { ok: false, error: valid.error };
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
