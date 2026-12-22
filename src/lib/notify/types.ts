import type { BillingCycle, SubscriptionStatus } from "@/lib/finance";

export type NotifyChannel = "ntfy" | "telegram" | "email";
export type NotifyEventType = "billing" | "trial" | "test";
export type NotifyLogStatus = "sent" | "failed";

export interface NotifyRulesConfig {
  leadDays: number[];
  trialEnabled: boolean;
  sendTime: string; // HH:MM (24h, TZ)
}

export interface NtfyConfig {
  enabled: boolean;
  serverUrl: string;
  topic: string;
  token: string;
}

export interface TelegramConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
}

export interface EmailConfig {
  enabled: boolean;
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  to: string;
}

export interface NotifySettings {
  rules: NotifyRulesConfig;
  ntfy: NtfyConfig;
  telegram: TelegramConfig;
  email: EmailConfig;
}

export type NotifyEnvOverrideMap = {
  leadDays: boolean;
  trialEnabled: boolean;
  sendTime: boolean;
  ntfyEnabled: boolean;
  ntfyServerUrl: boolean;
  ntfyTopic: boolean;
  ntfyToken: boolean;
  telegramEnabled: boolean;
  telegramBotToken: boolean;
  telegramChatId: boolean;
  emailEnabled: boolean;
  emailHost: boolean;
  emailPort: boolean;
  emailUser: boolean;
  emailPassword: boolean;
  emailFrom: boolean;
  emailTo: boolean;
};

export type SecretDisplayStatus = "已设置" | "未设置" | "无法解密";

export interface PublicNotifySettings {
  rules: NotifyRulesConfig;
  ntfy: {
    enabled: boolean;
    serverUrl: string;
    topic: string;
    tokenConfigured: boolean;
    tokenUnreadable: boolean;
    tokenDisplay: SecretDisplayStatus;
  };
  telegram: {
    enabled: boolean;
    botTokenConfigured: boolean;
    botTokenUnreadable: boolean;
    botTokenDisplay: SecretDisplayStatus;
    chatId: string;
  };
  email: {
    enabled: boolean;
    host: string;
    port: number;
    user: string;
    passwordConfigured: boolean;
    passwordUnreadable: boolean;
    passwordDisplay: SecretDisplayStatus;
    from: string;
    to: string;
  };
  schedulerDisabledByEnv: boolean;
  timeZone: string;
  envOverrides: NotifyEnvOverrideMap;
}

export interface NotifySettingsPatch {
  rules?: {
    leadDays?: string | number[];
    trialEnabled?: boolean;
    sendTime?: string;
  };
  ntfy?: {
    enabled?: boolean;
    serverUrl?: string;
    topic?: string;
    token?: string;
    clearToken?: boolean;
  };
  telegram?: {
    enabled?: boolean;
    botToken?: string;
    clearBotToken?: boolean;
    chatId?: string;
  };
  email?: {
    enabled?: boolean;
    host?: string;
    port?: number | string;
    user?: string;
    password?: string;
    clearPassword?: boolean;
    from?: string;
    to?: string;
  };
}

export interface ReminderSubscriptionInput {
  id: number;
  name: string;
  provider: string;
  currency: string;
  originalAmountCents: number;
  amountCents: number;
  autoRenew: boolean;
  trialEndDate: string | null;
  billingCycle: BillingCycle;
  intervalMonths?: number;
  billingAnchor?: string | null;
  startDate: string;
  nextBillingDate: string;
  status: SubscriptionStatus;
}

export interface DueReminderItem {
  subscription: ReminderSubscriptionInput;
  eventType: "billing" | "trial";
  dueDate: string; // YYYY-MM-DD
  leadDays: number;
  daysRemaining: number;
  isCatchUp: boolean;
}

export interface FormattedNotificationMessage {
  title: string;
  text: string;
}

export interface NotificationLogItem {
  id: number;
  subscriptionId: number | null;
  subscriptionName: string;
  eventType: NotifyEventType;
  dueDate: string;
  leadDays: number;
  channel: NotifyChannel;
  status: NotifyLogStatus;
  errorMessage: string;
  sentAt: string;
}

export interface ChannelDispatchResult {
  channel: NotifyChannel;
  attempted: boolean;
  sentCount: number;
  failedCount: number;
  errorMessage?: string;
}

export interface NotifyRunResult {
  disabled: boolean;
  checkedDate: string;
  checkedTime: string;
  timeZone: string;
  dueCount: number;
  channelResults: ChannelDispatchResult[];
}
