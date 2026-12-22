"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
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
    <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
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
      <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
        已设置（环境变量）
      </span>
    );
  }
  if (markedClear) {
    return (
      <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
        保存后清除
      </span>
    );
  }
  if (unreadable) {
    return (
      <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-300">
        无法解密
      </span>
    );
  }
  return (
    <span
      className={`ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border ${
        configured
          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
          : "bg-slate-100 text-slate-500 border-slate-200"
      }`}
    >
      {configured ? "已设置" : "未设置"}
    </span>
  );
}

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
    (restoredChannelSet.has("email") || (settings.email.enabled && settings.email.user.trim().length > 0))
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
          const settingsData = (await settingsRes.json()) as { settings?: PublicNotifySettings };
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
    <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">提醒推送</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            在订阅扣费前和试用到期前主动发送通知，支持 ntfy、Telegram Bot 和邮件（SMTP）；重启服务时会自动补发未过期的遗漏提醒。
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-4 py-2.5">
        <div>
          计算时区：
          <code className="ml-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-800">
            {settings.timeZone}
          </code>
        </div>
        <div>
          每日检查：
          <span className="ml-1 font-medium text-slate-800">
            {settings.rules.sendTime}
          </span>
        </div>
        <div>
          定时调度：
          <span
            className={`ml-1 font-medium ${
              settings.schedulerDisabledByEnv ? "text-amber-700" : "text-emerald-700"
            }`}
          >
            {settings.schedulerDisabledByEnv
              ? "已关闭（NOTIFY_ENABLED=false）"
              : "已开启（服务运行时自动检查）"}
          </span>
        </div>
      </div>

      {unreadableChannelLabels.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-medium">
              密钥文件丢失，请重新填写以下凭据：{unreadableChannelLabels.join("、")}
            </div>
            <p className="text-xs text-amber-800">
              对应渠道已保存的加密凭据无法解密。保存其他规则时会保留原密文不会被空值覆盖；只有重新填写新凭据或点击对应字段右侧「清除」才会替换。
            </p>
          </div>
        </div>
      )}

      {restoredCredentialLabels.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-medium">
              已恢复非敏感推送配置，备份不包含加密凭据与密钥文件，请重新填写以下凭据：{restoredCredentialLabels.join("、")}
            </div>
            <p className="text-xs text-amber-800">
              如需继续使用对应渠道推送，请补充 Token 或密码后保存推送设置（无需凭据的渠道可忽略）。
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Rules */}
        <div className="rounded-xl border border-slate-200 p-4 space-y-4 bg-slate-50/40">
          <h3 className="text-sm font-semibold text-slate-900">提醒规则</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="notify-lead-days" className="block text-xs font-medium text-slate-700 mb-1">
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
                className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                默认 3 天，多个天数用逗号分隔（如 7,3,1）
              </p>
            </div>

            <div>
              <label htmlFor="notify-send-time" className="block text-xs font-medium text-slate-700 mb-1">
                每日发送时间
                <EnvOverrideBadge active={env.sendTime} />
              </label>
              <input
                id="notify-send-time"
                type="time"
                disabled={env.sendTime}
                value={sendTime}
                onChange={(e) => setSendTime(e.target.value)}
                className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                按环境变量 TZ 所在时区计算（默认 09:00）
              </p>
            </div>

            <div className="flex items-start pt-6">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={env.trialEnabled}
                  checked={trialEnabled}
                  onChange={(e) => setTrialEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  启用试用到期提醒
                  <EnvOverrideBadge active={env.trialEnabled} />
                </span>
              </label>
            </div>
          </div>
        </div>

        {/* Channels Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* ntfy */}
          <div
            className={`rounded-xl border p-4 flex flex-col justify-between space-y-4 ${
              settings.ntfy.tokenUnreadable && !env.ntfyToken
                ? "border-amber-300"
                : "border-slate-200"
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-indigo-600" />
                  <span className="text-sm font-semibold text-slate-900">ntfy</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                    推荐
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="启用 ntfy 推送"
                    disabled={env.ntfyEnabled}
                    checked={ntfyEnabled}
                    onChange={(e) => setNtfyEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>启用</span>
                  <EnvOverrideBadge active={env.ntfyEnabled} />
                </label>
              </div>

              <div>
                <label htmlFor="ntfy-server-url" className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label htmlFor="ntfy-topic" className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="ntfy-token" className="text-xs font-medium text-slate-700">
                    Token（可选）
                    <SecretStatusBadge
                      configured={settings.ntfy.tokenConfigured}
                      unreadable={settings.ntfy.tokenUnreadable}
                      overriddenByEnv={env.ntfyToken}
                      markedClear={clearNtfyToken}
                    />
                  </label>
                  {(settings.ntfy.tokenConfigured || settings.ntfy.tokenUnreadable) && !env.ntfyToken && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearNtfyToken((v) => !v);
                        setNtfyTokenDraft("");
                      }}
                      className="text-[11px] text-rose-600 hover:underline"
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
                        ? "密钥丢失无法解密，请重填（留空保留原密文）"
                        : settings.ntfy.tokenConfigured
                          ? "已设置（留空保持不变）"
                          : "可选，填写 Access Token"
                  }
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => handleSendTest("ntfy")}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5 text-indigo-600" />
                <span>{testingChannel === "ntfy" ? "发送中..." : "发送测试消息"}</span>
              </button>
            </div>
          </div>

          {/* Telegram */}
          <div
            className={`rounded-xl border p-4 flex flex-col justify-between space-y-4 ${
              settings.telegram.botTokenUnreadable && !env.telegramBotToken
                ? "border-amber-300"
                : "border-slate-200"
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Send className="w-4 h-4 text-sky-600" />
                  <span className="text-sm font-semibold text-slate-900">Telegram Bot</span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="启用 Telegram 推送"
                    disabled={env.telegramEnabled}
                    checked={telegramEnabled}
                    onChange={(e) => setTelegramEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>启用</span>
                  <EnvOverrideBadge active={env.telegramEnabled} />
                </label>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="tg-bot-token" className="text-xs font-medium text-slate-700">
                    Bot Token
                    <SecretStatusBadge
                      configured={settings.telegram.botTokenConfigured}
                      unreadable={settings.telegram.botTokenUnreadable}
                      overriddenByEnv={env.telegramBotToken}
                      markedClear={clearTelegramBotToken}
                    />
                  </label>
                  {(settings.telegram.botTokenConfigured || settings.telegram.botTokenUnreadable) && !env.telegramBotToken && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearTelegramBotToken((v) => !v);
                        setTelegramBotTokenDraft("");
                      }}
                      className="text-[11px] text-rose-600 hover:underline"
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
                        ? "密钥丢失无法解密，请重填（留空保留原密文）"
                        : settings.telegram.botTokenConfigured
                          ? "已设置（留空保持不变）"
                          : "123456789:ABCdef..."
                  }
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label htmlFor="tg-chat-id" className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => handleSendTest("telegram")}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5 text-sky-600" />
                <span>{testingChannel === "telegram" ? "发送中..." : "发送测试消息"}</span>
              </button>
            </div>
          </div>

          {/* Email SMTP */}
          <div
            className={`rounded-xl border p-4 flex flex-col justify-between space-y-4 ${
              settings.email.passwordUnreadable && !env.emailPassword
                ? "border-amber-300"
                : "border-slate-200"
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-teal-600" />
                  <span className="text-sm font-semibold text-slate-900">邮件（SMTP）</span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    aria-label="启用邮件推送"
                    disabled={env.emailEnabled}
                    checked={emailEnabled}
                    onChange={(e) => setEmailEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>启用</span>
                  <EnvOverrideBadge active={env.emailEnabled} />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label htmlFor="smtp-host" className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-port" className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="smtp-user" className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="smtp-password" className="text-xs font-medium text-slate-700">
                      密码
                      <SecretStatusBadge
                        configured={settings.email.passwordConfigured}
                        unreadable={settings.email.passwordUnreadable}
                        overriddenByEnv={env.emailPassword}
                        markedClear={clearEmailPassword}
                      />
                    </label>
                    {(settings.email.passwordConfigured || settings.email.passwordUnreadable) && !env.emailPassword && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearEmailPassword((v) => !v);
                          setEmailPasswordDraft("");
                        }}
                        className="text-[11px] text-rose-600 hover:underline"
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
                    className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="smtp-from" className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label htmlFor="smtp-to" className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => handleSendTest("email")}
                disabled={testingChannel !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5 text-teal-600" />
                <span>{testingChannel === "email" ? "发送中..." : "发送测试消息"}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? "保存中..." : "保存推送设置"}</span>
          </button>
        </div>
      </form>

      {/* Recent 20 Notification Logs */}
      <div className="space-y-3 pt-2 border-t border-slate-100">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            最近发送记录（最近 {logs.length} / 20 条）
          </h3>
          <button
            type="button"
            onClick={refreshLogs}
            disabled={refreshingLogs}
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingLogs ? "animate-spin" : ""}`} />
            <span>刷新</span>
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
            暂无发送记录。配置推送渠道后，可点击「发送测试消息」验证。
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-medium">时间</th>
                  <th className="py-2.5 px-3 font-medium">渠道</th>
                  <th className="py-2.5 px-3 font-medium">订阅 / 类型</th>
                  <th className="py-2.5 px-3 font-medium">扣费 / 截止日</th>
                  <th className="py-2.5 px-3 font-medium">状态</th>
                  <th className="py-2.5 px-3 font-medium">失败原因</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap" suppressHydrationWarning>
                      {formatTimestamp(log.sentAt)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-medium text-slate-800">
                      {channelLabel(log.channel)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-800">
                      <span className="font-medium">{log.subscriptionName || "—"}</span>
                      <span className="ml-1.5 text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {eventTypeLabel(log)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {log.eventType === "test" ? "—" : log.dueDate}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {log.status === "sent" ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>成功</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>失败</span>
                        </span>
                      )}
                    </td>
                    <td
                      className="py-2.5 px-3 text-rose-600 max-w-xs truncate"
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
      </div>
    </section>
  );
}
