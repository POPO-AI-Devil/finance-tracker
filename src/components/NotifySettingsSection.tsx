"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Mail,
  RefreshCw,
  Save,
  Send,
  Smartphone,
} from "lucide-react";
import type {
  NotificationLogItem,
  NotifyChannel,
  NotifySettingsPatch,
  PublicNotifySettings,
} from "@/lib/notify/types";

export interface InitialNotifyState {
  settings: PublicNotifySettings;
  logs: NotificationLogItem[];
}

function formatTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function channelLabel(channel: NotifyChannel): string {
  switch (channel) {
    case "ntfy":
      return "ntfy";
    case "telegram":
      return "Telegram";
    case "email":
      return "邮件";
  }
}

function eventTypeLabel(log: NotificationLogItem): string {
  if (log.eventType === "test") return "测试消息";
  if (log.eventType === "trial") return `试用到期 · 提前 ${log.leadDays} 天`;
  return `扣费提醒 · 提前 ${log.leadDays} 天`;
}

function EnvOverrideBadge({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <span className="ml-1.5 inline-flex items-center px-2 h-5 rounded-full text-xs font-medium bg-[var(--lp-accent-soft)] text-[var(--lp-accent)] whitespace-nowrap">
      环境变量优先
    </span>
  );
}

function SecretStatusBadge({
  configured,
  unreadable,
  overriddenByEnv,
  markedClear,
}: {
  configured: boolean;
  unreadable: boolean;
  overriddenByEnv: boolean;
  markedClear: boolean;
}) {
  if (overriddenByEnv) {
    return (
      <span className="ml-1.5 inline-flex items-center px-2 h-5 rounded-full text-xs font-medium bg-[var(--lp-accent-soft)] text-[var(--lp-accent)] whitespace-nowrap">
        已设置（环境变量）
      </span>
    );
  }
  if (markedClear) {
    return (
      <span className="ml-1.5 inline-flex items-center px-2 h-5 rounded-full text-xs font-medium bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)] whitespace-nowrap">
        保存后清除
      </span>
    );
  }
  if (unreadable) {
    return (
      <span className="ml-1.5 inline-flex items-center px-2 h-5 rounded-full text-xs font-medium bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)] whitespace-nowrap">
        无法解密
      </span>
    );
  }
  return (
    <span
      className={`ml-1.5 inline-flex items-center px-2 h-5 rounded-full text-xs font-medium whitespace-nowrap ${
        configured
          ? "bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)]"
          : "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)]"
      }`}
    >
      {configured ? "已设置" : "未设置"}
    </span>
  );
}

const INPUT_CLASS =
  "w-full h-9 px-3 text-[13px] rounded-[var(--lp-radius-sm)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] focus:outline-none focus:border-[var(--lp-accent)] focus:ring-2 focus:ring-[var(--lp-accent-ring)] disabled:bg-[var(--lp-surface-strong)] disabled:text-[var(--lp-ink-muted)]";

export function NotifySettingsSection({
  initialState,
  refreshKey = 0,
  restoredCredentialChannels = [],
}: {
  initialState: InitialNotifyState;
  refreshKey?: number;
  restoredCredentialChannels?: NotifyChannel[];
}) {
  const [settings, setSettings] = useState<PublicNotifySettings>(initialState.settings);
  const [logs, setLogs] = useState<NotificationLogItem[]>(initialState.logs);

  // Rules draft state
  const [leadDaysText, setLeadDaysText] = useState(
    initialState.settings.rules.leadDays.join(","),
  );
  const [trialEnabled, setTrialEnabled] = useState(
    initialState.settings.rules.trialEnabled,
  );
  const [sendTime, setSendTime] = useState(initialState.settings.rules.sendTime);

  // ntfy draft state
  const [ntfyEnabled, setNtfyEnabled] = useState(initialState.settings.ntfy.enabled);
  const [ntfyServerUrl, setNtfyServerUrl] = useState(
    initialState.settings.ntfy.serverUrl,
  );
  const [ntfyTopic, setNtfyTopic] = useState(initialState.settings.ntfy.topic);
  const [ntfyTokenDraft, setNtfyTokenDraft] = useState("");
  const [clearNtfyToken, setClearNtfyToken] = useState(false);

  // Telegram draft state
  const [telegramEnabled, setTelegramEnabled] = useState(
    initialState.settings.telegram.enabled,
  );
  const [telegramChatId, setTelegramChatId] = useState(
    initialState.settings.telegram.chatId,
  );
  const [telegramBotTokenDraft, setTelegramBotTokenDraft] = useState("");
  const [clearTelegramBotToken, setClearTelegramBotToken] = useState(false);

  // Email draft state
  const [emailEnabled, setEmailEnabled] = useState(initialState.settings.email.enabled);
  const [emailHost, setEmailHost] = useState(initialState.settings.email.host);
  const [emailPortText, setEmailPortText] = useState(
    String(initialState.settings.email.port),
  );
  const [emailUser, setEmailUser] = useState(initialState.settings.email.user);
  const [emailPasswordDraft, setEmailPasswordDraft] = useState("");
  const [clearEmailPassword, setClearEmailPassword] = useState(false);
  const [emailFrom, setEmailFrom] = useState(initialState.settings.email.from);
  const [emailTo, setEmailTo] = useState(initialState.settings.email.to);

  const [saving, setSaving] = useState(false);
  const [testingChannel, setTestingChannel] = useState<NotifyChannel | null>(null);
  const [refreshingLogs, setRefreshingLogs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const env = settings.envOverrides;
  const unreadableChannelLabels: string[] = [];
  if (settings.ntfy.tokenUnreadable && !env.ntfyToken) {
    unreadableChannelLabels.push("ntfy（Token）");
  }
  if (settings.telegram.botTokenUnreadable && !env.telegramBotToken) {
    unreadableChannelLabels.push("Telegram Bot（Bot Token）");
  }
  if (settings.email.passwordUnreadable && !env.emailPassword) {
    unreadableChannelLabels.push("邮件（SMTP 密码）");
  }

  const restoredChannelSet = new Set(restoredCredentialChannels);
  const restoredCredentialLabels: string[] = [];
  if (
    !settings.ntfy.tokenUnreadable &&
    !settings.ntfy.tokenConfigured &&
    !env.ntfyToken &&
    restoredChannelSet.has("ntfy")
  ) {
    restoredCredentialLabels.push("ntfy（Token，如有）");
  }
  if (
    !settings.telegram.botTokenUnreadable &&
    !settings.telegram.botTokenConfigured &&
    !env.telegramBotToken &&
    (restoredChannelSet.has("telegram") || settings.telegram.enabled)
  ) {
    restoredCredentialLabels.push("Telegram Bot（Bot Token）");
  }
  if (
    !settings.email.passwordUnreadable &&
    !settings.email.passwordConfigured &&
    !env.emailPassword &&
    (restoredChannelSet.has("email") ||
      (settings.email.enabled && settings.email.user.trim().length > 0))
  ) {
    restoredCredentialLabels.push("邮件（SMTP 密码）");
  }

  function syncDraftsFromPublic(next: PublicNotifySettings) {
    setSettings(next);
    setLeadDaysText(next.rules.leadDays.join(","));
    setTrialEnabled(next.rules.trialEnabled);
    setSendTime(next.rules.sendTime);
    setNtfyEnabled(next.ntfy.enabled);
    setNtfyServerUrl(next.ntfy.serverUrl);
    setNtfyTopic(next.ntfy.topic);
    setNtfyTokenDraft("");
    setClearNtfyToken(false);
    setTelegramEnabled(next.telegram.enabled);
    setTelegramChatId(next.telegram.chatId);
    setTelegramBotTokenDraft("");
    setClearTelegramBotToken(false);
    setEmailEnabled(next.email.enabled);
    setEmailHost(next.email.host);
    setEmailPortText(String(next.email.port));
    setEmailUser(next.email.user);
    setEmailPasswordDraft("");
    setClearEmailPassword(false);
    setEmailFrom(next.email.from);
    setEmailTo(next.email.to);
  }

  useEffect(() => {
    if (refreshKey === 0) return;
    let cancelled = false;
    async function reloadFromServer() {
      try {
        const [settingsRes, logsRes] = await Promise.all([
          fetch("/api/notify/settings", { cache: "no-store" }),
          fetch("/api/notify/logs?limit=20", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (settingsRes.ok) {
          const settingsData = (await settingsRes.json()) as {
            settings?: PublicNotifySettings;
          };
          if (!cancelled && settingsData.settings) {
            syncDraftsFromPublic(settingsData.settings);
          }
        }
        if (logsRes.ok) {
          const logsData = (await logsRes.json()) as { logs?: NotificationLogItem[] };
          if (!cancelled && logsData.logs) {
            setLogs(logsData.logs);
          }
        }
      } catch {
        // Ignore transient reload failures; router.refresh still updates server state.
      }
    }
    void reloadFromServer();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  function buildNtfyPatch(): NonNullable<NotifySettingsPatch["ntfy"]> {
    return {
      enabled: env.ntfyEnabled ? undefined : ntfyEnabled,
      serverUrl: env.ntfyServerUrl ? undefined : ntfyServerUrl,
      topic: env.ntfyTopic ? undefined : ntfyTopic,
      ...(clearNtfyToken
        ? { clearToken: true }
        : ntfyTokenDraft.trim()
          ? { token: ntfyTokenDraft.trim() }
          : {}),
    };
  }

  function buildTelegramPatch(): NonNullable<NotifySettingsPatch["telegram"]> {
    return {
      enabled: env.telegramEnabled ? undefined : telegramEnabled,
      chatId: env.telegramChatId ? undefined : telegramChatId,
      ...(clearTelegramBotToken
        ? { clearBotToken: true }
        : telegramBotTokenDraft.trim()
          ? { botToken: telegramBotTokenDraft.trim() }
          : {}),
    };
  }

  function buildEmailPatch(): NonNullable<NotifySettingsPatch["email"]> {
    return {
      enabled: env.emailEnabled ? undefined : emailEnabled,
      host: env.emailHost ? undefined : emailHost,
      port: env.emailPort ? undefined : emailPortText,
      user: env.emailUser ? undefined : emailUser,
      from: env.emailFrom ? undefined : emailFrom,
      to: env.emailTo ? undefined : emailTo,
      ...(clearEmailPassword
        ? { clearPassword: true }
        : emailPasswordDraft.trim()
          ? { password: emailPasswordDraft.trim() }
          : {}),
    };
  }

  async function refreshLogs() {
    setRefreshingLogs(true);
    try {
      const res = await fetch("/api/notify/logs?limit=20", { cache: "no-store" });
      if (!res.ok) {
        throw new Error("加载发送记录失败");
      }
      const data = (await res.json()) as { logs: NotificationLogItem[] };
      setLogs(data.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载发送记录失败");
    } finally {
      setRefreshingLogs(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);

    const payload: NotifySettingsPatch = {
      rules: {
        leadDays: env.leadDays ? undefined : leadDaysText,
        trialEnabled: env.trialEnabled ? undefined : trialEnabled,
        sendTime: env.sendTime ? undefined : sendTime,
      },
      ntfy: buildNtfyPatch(),
      telegram: buildTelegramPatch(),
      email: buildEmailPatch(),
    };

    try {
      const res = await fetch("/api/notify/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        settings?: PublicNotifySettings;
      };
      if (!res.ok || !data.settings) {
        throw new Error(data.error ?? "保存推送设置失败");
      }
      syncDraftsFromPublic(data.settings);
      setNotice("提醒推送配置已保存");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存推送设置失败");
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest(channel: NotifyChannel) {
    setTestingChannel(channel);
    setError(null);
    setNotice(null);

    const draftConfig =
      channel === "ntfy"
        ? buildNtfyPatch()
        : channel === "telegram"
          ? buildTelegramPatch()
          : buildEmailPatch();

    try {
      const res = await fetch("/api/notify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          config: draftConfig,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
      };
      await refreshLogs();
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? "发送测试消息失败");
      }
      setNotice(`${channelLabel(channel)} 测试消息发送成功`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送测试消息失败");
    } finally {
      setTestingChannel(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Single-Line Scheduler Status Bar */}
      <div className="rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0">
            提醒推送调度
          </h2>
          <span
            className={`inline-flex items-center h-[22px] px-2.5 rounded-full text-xs font-medium ${
              settings.schedulerDisabledByEnv
                ? "bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)]"
                : "bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)]"
            }`}
          >
            {settings.schedulerDisabledByEnv
              ? "已关闭（NOTIFY_ENABLED=false）"
              : `已开启 · 每日 ${settings.rules.sendTime}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--lp-ink-secondary)] lp-tabular">
          <span>
            时区：
            <code className="ml-1 px-1.5 py-0.5 rounded-[var(--lp-radius-xs)] bg-[var(--lp-canvas)] font-mono text-[var(--lp-ink-primary)]">
              {settings.timeZone}
            </code>
          </span>
          <span>重启服务自动补发遗漏提醒</span>
        </div>
      </div>

      {unreadableChannelLabels.length > 0 && (
        <div
          role="alert"
          className="rounded-[var(--lp-radius-md)] bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)] px-4 py-3 text-xs flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <div className="font-semibold">
              密钥文件丢失，请重新填写以下凭据：{unreadableChannelLabels.join("、")}
            </div>
            <p className="leading-relaxed">
              对应渠道已保存的加密凭据无法解密。保存其他规则时会保留原密文不会被空值覆盖；只有重新填写新凭据或点击对应字段右侧「清除」才会替换。
            </p>
          </div>
        </div>
      )}

      {restoredCredentialLabels.length > 0 && (
        <div
          role="alert"
          className="rounded-[var(--lp-radius-md)] bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)] px-4 py-3 text-xs flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <div className="font-semibold">
              已恢复非敏感推送配置，备份不包含加密凭据与密钥文件，请重新填写以下凭据：
              {restoredCredentialLabels.join("、")}
            </div>
            <p className="leading-relaxed">
              如需继续使用对应渠道推送，请补充 Token 或密码后保存推送设置（无需凭据的渠道可忽略）。
            </p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-4 py-2.5 text-xs font-medium"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] px-4 py-2.5 text-xs font-medium"
        >
          {notice}
        </div>
      )}

      <form onSubmit={handleSaveSettings} className="space-y-5">
        {/* Reminder Rules Panel */}
        <section className="rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-5 space-y-4">
          <h3 className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)] m-0">
            提醒规则
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="notify-lead-days"
                className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1.5"
              >
                提前提醒天数
                <EnvOverrideBadge active={env.leadDays} />
              </label>
              <input
                id="notify-lead-days"
                type="text"
                disabled={env.leadDays}
                value={leadDaysText}
                onChange={(e) => setLeadDaysText(e.target.value)}
                placeholder="3 或 7,3,1"
                className={`${INPUT_CLASS} lp-tabular`}
              />
              <p className="text-xs text-[var(--lp-ink-muted)] mt-1">
                默认 3 天，多个天数用逗号分隔（如 7,3,1）
              </p>
            </div>

            <div>
              <label
                htmlFor="notify-send-time"
                className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1.5"
              >
                每日发送时间
                <EnvOverrideBadge active={env.sendTime} />
              </label>
              <input
                id="notify-send-time"
                type="time"
                disabled={env.sendTime}
                value={sendTime}
                onChange={(e) => setSendTime(e.target.value)}
                className={`${INPUT_CLASS} lp-tabular`}
              />
              <p className="text-xs text-[var(--lp-ink-muted)] mt-1">
                按环境变量 TZ 所在时区计算（默认 09:00）
              </p>
            </div>

            <div className="flex items-start md:pt-7">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--lp-ink-primary)] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={env.trialEnabled}
                  checked={trialEnabled}
                  onChange={(e) => setTrialEnabled(e.target.checked)}
                  className="accent-[var(--lp-accent)]"
                />
                <span>
                  启用试用到期提醒
                  <EnvOverrideBadge active={env.trialEnabled} />
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* 3-Column Non-Nested Channel Config Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* ntfy */}
          <div
            className={`rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-4 flex flex-col justify-between gap-4 ${
              settings.ntfy.tokenUnreadable && !env.ntfyToken
                ? "ring-1 ring-[var(--lp-warning-fg)]"
                : ""
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--lp-hairline)]">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[var(--lp-accent)]" aria-hidden="true" />
                  <span className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)]">
                    ntfy
                  </span>
                  <span className="inline-flex items-center px-2 h-5 rounded-full text-xs font-medium bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] whitespace-nowrap">
                    推荐
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--lp-ink-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="启用 ntfy 推送"
                    disabled={env.ntfyEnabled}
                    checked={ntfyEnabled}
                    onChange={(e) => setNtfyEnabled(e.target.checked)}
                    className="accent-[var(--lp-accent)]"
                  />
                  <span>启用</span>
                  <EnvOverrideBadge active={env.ntfyEnabled} />
                </label>
              </div>

              <div>
                <label
                  htmlFor="ntfy-server-url"
                  className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                >
                  服务器地址
                  <EnvOverrideBadge active={env.ntfyServerUrl} />
                </label>
                <input
                  id="ntfy-server-url"
                  type="url"
                  disabled={env.ntfyServerUrl}
                  value={ntfyServerUrl}
                  onChange={(e) => setNtfyServerUrl(e.target.value)}
                  placeholder="https://ntfy.sh"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="ntfy-topic"
                  className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                >
                  Topic
                  <EnvOverrideBadge active={env.ntfyTopic} />
                </label>
                <input
                  id="ntfy-topic"
                  type="text"
                  disabled={env.ntfyTopic}
                  value={ntfyTopic}
                  onChange={(e) => setNtfyTopic(e.target.value)}
                  placeholder="例如：my-finance-alerts"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label
                    htmlFor="ntfy-token"
                    className="text-xs font-medium text-[var(--lp-ink-secondary)]"
                  >
                    Token（可选）
                    <SecretStatusBadge
                      configured={settings.ntfy.tokenConfigured}
                      unreadable={settings.ntfy.tokenUnreadable}
                      overriddenByEnv={env.ntfyToken}
                      markedClear={clearNtfyToken}
                    />
                  </label>
                  {(settings.ntfy.tokenConfigured || settings.ntfy.tokenUnreadable) &&
                    !env.ntfyToken && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearNtfyToken((v) => !v);
                          setNtfyTokenDraft("");
                        }}
                        className="text-xs font-medium text-[var(--lp-danger-fg)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        {clearNtfyToken ? "撤销清除" : "清除"}
                      </button>
                    )}
                </div>
                <input
                  id="ntfy-token"
                  type="password"
                  autoComplete="new-password"
                  disabled={env.ntfyToken || clearNtfyToken}
                  value={ntfyTokenDraft}
                  onChange={(e) => setNtfyTokenDraft(e.target.value)}
                  placeholder={
                    env.ntfyToken
                      ? "已由环境变量覆盖"
                      : settings.ntfy.tokenUnreadable
                        ? "密钥丢失无法解密，请重填"
                        : settings.ntfy.tokenConfigured
                          ? "已设置（留空保持不变）"
                          : "可选，填写 Access Token"
                  }
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="pt-2.5 border-t border-[var(--lp-hairline)] flex justify-end">
              <button
                type="button"
                onClick={() => handleSendTest("ntfy")}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--lp-radius-sm)] text-xs font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-[var(--lp-accent)]" aria-hidden="true" />
                <span>{testingChannel === "ntfy" ? "发送中…" : "发送测试消息"}</span>
              </button>
            </div>
          </div>

          {/* Telegram */}
          <div
            className={`rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-4 flex flex-col justify-between gap-4 ${
              settings.telegram.botTokenUnreadable && !env.telegramBotToken
                ? "ring-1 ring-[var(--lp-warning-fg)]"
                : ""
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--lp-hairline)]">
                <div className="flex items-center gap-2">
                  <Send className="w-4 h-4 text-[var(--lp-accent)]" aria-hidden="true" />
                  <span className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)]">
                    Telegram Bot
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--lp-ink-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="启用 Telegram 推送"
                    disabled={env.telegramEnabled}
                    checked={telegramEnabled}
                    onChange={(e) => setTelegramEnabled(e.target.checked)}
                    className="accent-[var(--lp-accent)]"
                  />
                  <span>启用</span>
                  <EnvOverrideBadge active={env.telegramEnabled} />
                </label>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label
                    htmlFor="tg-bot-token"
                    className="text-xs font-medium text-[var(--lp-ink-secondary)]"
                  >
                    Bot Token
                    <SecretStatusBadge
                      configured={settings.telegram.botTokenConfigured}
                      unreadable={settings.telegram.botTokenUnreadable}
                      overriddenByEnv={env.telegramBotToken}
                      markedClear={clearTelegramBotToken}
                    />
                  </label>
                  {(settings.telegram.botTokenConfigured ||
                    settings.telegram.botTokenUnreadable) &&
                    !env.telegramBotToken && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearTelegramBotToken((v) => !v);
                          setTelegramBotTokenDraft("");
                        }}
                        className="text-xs font-medium text-[var(--lp-danger-fg)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        {clearTelegramBotToken ? "撤销清除" : "清除"}
                      </button>
                    )}
                </div>
                <input
                  id="tg-bot-token"
                  type="password"
                  autoComplete="new-password"
                  disabled={env.telegramBotToken || clearTelegramBotToken}
                  value={telegramBotTokenDraft}
                  onChange={(e) => setTelegramBotTokenDraft(e.target.value)}
                  placeholder={
                    env.telegramBotToken
                      ? "已由环境变量覆盖"
                      : settings.telegram.botTokenUnreadable
                        ? "密钥丢失无法解密，请重填"
                        : settings.telegram.botTokenConfigured
                          ? "已设置（留空保持不变）"
                          : "123456789:ABCdef…"
                  }
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="tg-chat-id"
                  className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                >
                  Chat ID
                  <EnvOverrideBadge active={env.telegramChatId} />
                </label>
                <input
                  id="tg-chat-id"
                  type="text"
                  disabled={env.telegramChatId}
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="例如：123456789"
                  className={`${INPUT_CLASS} lp-tabular`}
                />
              </div>
            </div>

            <div className="pt-2.5 border-t border-[var(--lp-hairline)] flex justify-end">
              <button
                type="button"
                onClick={() => handleSendTest("telegram")}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--lp-radius-sm)] text-xs font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-[var(--lp-accent)]" aria-hidden="true" />
                <span>{testingChannel === "telegram" ? "发送中…" : "发送测试消息"}</span>
              </button>
            </div>
          </div>

          {/* Email SMTP */}
          <div
            className={`rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-4 flex flex-col justify-between gap-4 ${
              settings.email.passwordUnreadable && !env.emailPassword
                ? "ring-1 ring-[var(--lp-warning-fg)]"
                : ""
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--lp-hairline)]">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[var(--lp-sub-accent)]" aria-hidden="true" />
                  <span className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)]">
                    邮件（SMTP）
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--lp-ink-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="启用邮件推送"
                    disabled={env.emailEnabled}
                    checked={emailEnabled}
                    onChange={(e) => setEmailEnabled(e.target.checked)}
                    className="accent-[var(--lp-accent)]"
                  />
                  <span>启用</span>
                  <EnvOverrideBadge active={env.emailEnabled} />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label
                    htmlFor="smtp-host"
                    className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                  >
                    SMTP 主机
                    <EnvOverrideBadge active={env.emailHost} />
                  </label>
                  <input
                    id="smtp-host"
                    type="text"
                    disabled={env.emailHost}
                    value={emailHost}
                    onChange={(e) => setEmailHost(e.target.value)}
                    placeholder="smtp.example.com"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label
                    htmlFor="smtp-port"
                    className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                  >
                    端口
                    <EnvOverrideBadge active={env.emailPort} />
                  </label>
                  <input
                    id="smtp-port"
                    type="number"
                    min={1}
                    max={65535}
                    disabled={env.emailPort}
                    value={emailPortText}
                    onChange={(e) => setEmailPortText(e.target.value)}
                    placeholder="587"
                    className={`${INPUT_CLASS} lp-tabular`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="smtp-user"
                    className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                  >
                    用户名
                    <EnvOverrideBadge active={env.emailUser} />
                  </label>
                  <input
                    id="smtp-user"
                    type="text"
                    disabled={env.emailUser}
                    value={emailUser}
                    onChange={(e) => setEmailUser(e.target.value)}
                    placeholder="user@example.com"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1 gap-1">
                    <label
                      htmlFor="smtp-password"
                      className="text-xs font-medium text-[var(--lp-ink-secondary)]"
                    >
                      密码
                      <SecretStatusBadge
                        configured={settings.email.passwordConfigured}
                        unreadable={settings.email.passwordUnreadable}
                        overriddenByEnv={env.emailPassword}
                        markedClear={clearEmailPassword}
                      />
                    </label>
                    {(settings.email.passwordConfigured ||
                      settings.email.passwordUnreadable) &&
                      !env.emailPassword && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearEmailPassword((v) => !v);
                            setEmailPasswordDraft("");
                          }}
                          className="text-xs font-medium text-[var(--lp-danger-fg)] hover:underline whitespace-nowrap cursor-pointer"
                        >
                          {clearEmailPassword ? "撤销" : "清除"}
                        </button>
                      )}
                  </div>
                  <input
                    id="smtp-password"
                    type="password"
                    autoComplete="new-password"
                    disabled={env.emailPassword || clearEmailPassword}
                    value={emailPasswordDraft}
                    onChange={(e) => setEmailPasswordDraft(e.target.value)}
                    placeholder={
                      env.emailPassword
                        ? "环境变量"
                        : settings.email.passwordUnreadable
                          ? "密钥丢失，请重填"
                          : settings.email.passwordConfigured
                            ? "已设置"
                            : "密码 / 授权码"
                    }
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="smtp-from"
                    className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                  >
                    发件人
                    <EnvOverrideBadge active={env.emailFrom} />
                  </label>
                  <input
                    id="smtp-from"
                    type="text"
                    disabled={env.emailFrom}
                    value={emailFrom}
                    onChange={(e) => setEmailFrom(e.target.value)}
                    placeholder="noreply@example.com"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label
                    htmlFor="smtp-to"
                    className="block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1"
                  >
                    收件人
                    <EnvOverrideBadge active={env.emailTo} />
                  </label>
                  <input
                    id="smtp-to"
                    type="text"
                    disabled={env.emailTo}
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                    placeholder="me@example.com"
                    className={INPUT_CLASS}
                  />
                </div>
              </div>
            </div>

            <div className="pt-2.5 border-t border-[var(--lp-hairline)] flex justify-end">
              <button
                type="button"
                onClick={() => handleSendTest("email")}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--lp-radius-sm)] text-xs font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-[var(--lp-sub-accent)]" aria-hidden="true" />
                <span>{testingChannel === "email" ? "发送中…" : "发送测试消息"}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>{saving ? "保存中…" : "保存推送设置"}</span>
          </button>
        </div>
      </form>

      {/* Borderless Notification Logs Table */}
      <section className="space-y-3 pt-2 border-t border-[var(--lp-hairline)]">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0 lp-tabular">
            最近发送记录（{logs.length} / 20）
          </h3>
          <button
            type="button"
            onClick={refreshLogs}
            disabled={refreshingLogs}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-ink-secondary)] hover:bg-[var(--lp-surface)] hover:text-[var(--lp-ink-primary)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshingLogs ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>刷新</span>
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--lp-ink-muted)] rounded-[var(--lp-radius-md)] border border-dashed border-[var(--lp-hairline-strong)]">
            暂无发送记录。配置推送渠道后，可点击「发送测试消息」验证。
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse">
              <colgroup>
                <col className="w-[164px]" />
                <col className="w-[96px]" />
                <col className="w-[28%]" />
                <col className="w-[116px]" />
                <col className="w-[88px]" />
                <col />
              </colgroup>
              <thead>
                <tr className="text-xs font-semibold text-[var(--lp-ink-muted)] border-b border-[var(--lp-hairline-strong)]">
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">时间</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">渠道</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">订阅 / 类型</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">扣费 / 截止日</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">状态</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">失败原因</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr
                    key={log.id}
                    className="h-12 border-b border-[var(--lp-hairline)] hover:bg-[var(--lp-surface)] transition-colors duration-150 text-xs"
                  >
                    <td
                      className="py-2.5 px-3 text-left align-middle text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap"
                      suppressHydrationWarning
                    >
                      {formatTimestamp(log.sentAt)}
                    </td>
                    <td className="py-2.5 px-3 text-left align-middle whitespace-nowrap font-medium text-[var(--lp-ink-primary)]">
                      {channelLabel(log.channel)}
                    </td>
                    <td className="py-2.5 px-3 text-left align-middle text-[var(--lp-ink-primary)]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          title={log.subscriptionName || undefined}
                          className="font-medium truncate"
                        >
                          {log.subscriptionName || "—"}
                        </span>
                        <span className="inline-flex items-center h-[22px] px-2 rounded-full text-xs font-medium bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)] whitespace-nowrap shrink-0">
                          {eventTypeLabel(log)}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-left align-middle font-mono text-[var(--lp-ink-secondary)] whitespace-nowrap">
                      {log.eventType === "test" ? "—" : log.dueDate}
                    </td>
                    <td className="py-2.5 px-3 text-left align-middle whitespace-nowrap">
                      {log.status === "sent" ? (
                        <span className="inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-xs font-medium bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] whitespace-nowrap">
                          <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>成功</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-xs font-medium bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] whitespace-nowrap">
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>失败</span>
                        </span>
                      )}
                    </td>
                    <td
                      className="py-2.5 px-3 text-left align-middle text-[var(--lp-danger-fg)] truncate"
                      title={log.errorMessage || undefined}
                    >
                      {log.errorMessage || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
