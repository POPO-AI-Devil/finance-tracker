import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import { getDb, getDbFilePath } from "@/db";
import { acquireBackupSqliteLock } from "@/lib/backup";
import { notificationLog, subscriptions } from "@/db/schema";
import { sendToChannel, type ChannelDeliveryDeps } from "./channels";
import {
  buildReminderDedupKey,
  calculateDueReminders,
  filterUnsentRemindersForChannel,
  formatReminderMessage,
  formatTestNotificationMessage,
} from "./rules";
import {
  applyEnvOverrides,
  getEffectiveNotifySettings,
  isNotifySchedulerDisabledByEnv,
  mergeNotifySettingsPatch,
  readStoredNotifySettings,
  validateChannelConfigForDelivery,
} from "./settings";
import { getDateTimePartsInTz } from "./timezone";
import type {
  ChannelDispatchResult,
  DueReminderItem,
  NotificationLogItem,
  NotifyChannel,
  NotifyRunResult,
  NotifySettingsPatch,
} from "./types";

const ALL_CHANNELS: readonly NotifyChannel[] = ["ntfy", "telegram", "email"];

// Serialize the read/send/log sequence across processes without locking finance writes.
async function withNotifyLock<T>(fn: () => Promise<T>): Promise<T> {
  const release = await acquireBackupSqliteLock({
    backupsDir: getDbFilePath() + ".notify.sqlite-lock",
    timeoutMs: 60_000,
  });
  try {
    return await fn();
  } finally {
    release();
  }
}

export function listNotificationLogs(limit = 20): NotificationLogItem[] {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const db = getDb();
  return db
    .select({
      id: notificationLog.id,
      subscriptionId: notificationLog.subscriptionId,
      subscriptionName: notificationLog.subscriptionName,
      eventType: notificationLog.eventType,
      dueDate: notificationLog.dueDate,
      leadDays: notificationLog.leadDays,
      channel: notificationLog.channel,
      status: notificationLog.status,
      errorMessage: notificationLog.errorMessage,
      sentAt: notificationLog.sentAt,
    })
    .from(notificationLog)
    .orderBy(desc(notificationLog.sentAt), desc(notificationLog.id))
    .limit(safeLimit)
    .all();
}

function loadSentDedupKeys(currentDate: string): Set<string> {
  const db = getDb();
  const rows = db
    .select({
      subscriptionId: notificationLog.subscriptionId,
      dueDate: notificationLog.dueDate,
      leadDays: notificationLog.leadDays,
      channel: notificationLog.channel,
    })
    .from(notificationLog)
    .where(
      and(
        eq(notificationLog.status, "sent"),
        gte(notificationLog.dueDate, currentDate),
        isNotNull(notificationLog.subscriptionId),
      ),
    )
    .all();

  const keys = new Set<string>();
  for (const row of rows) {
    if (row.subscriptionId !== null) {
      keys.add(
        buildReminderDedupKey(
          row.subscriptionId,
          row.dueDate,
          row.leadDays,
          row.channel,
        ),
      );
    }
  }
  return keys;
}

function recordReminderBatchLogs(
  reminders: DueReminderItem[],
  channel: NotifyChannel,
  status: "sent" | "failed",
  errorMessage: string,
  sentAtIso: string,
): void {
  if (reminders.length === 0) return;
  const db = getDb();
  db.transaction((tx) => {
    for (const item of reminders) {
      tx.insert(notificationLog)
        .values({
          subscriptionId: item.subscription.id,
          subscriptionName: item.subscription.name,
          eventType: item.eventType,
          dueDate: item.dueDate,
          leadDays: item.leadDays,
          channel,
          status,
          errorMessage,
          sentAt: sentAtIso,
        })
        .onConflictDoNothing()
        .run();
    }
  });
}

export async function runNotificationCheck(options?: {
  now?: Date;
  deps?: ChannelDeliveryDeps;
  ignoreGlobalEnvDisable?: boolean;
}): Promise<NotifyRunResult> {
  return withNotifyLock(async () => {
    const now = options?.now ?? new Date();
    const { date: currentDate, time: currentTime, timeZone } = getDateTimePartsInTz(now);

    if (!options?.ignoreGlobalEnvDisable && isNotifySchedulerDisabledByEnv()) {
      return {
        disabled: true,
        checkedDate: currentDate,
        checkedTime: currentTime,
        timeZone,
        dueCount: 0,
        channelResults: [],
      };
    }

    const { settings } = getEffectiveNotifySettings();
    const enabledChannels = ALL_CHANNELS.filter((ch) => settings[ch].enabled);
    if (enabledChannels.length === 0) {
      return {
        disabled: false,
        checkedDate: currentDate,
        checkedTime: currentTime,
        timeZone,
        dueCount: 0,
        channelResults: [],
      };
    }

    const db = getDb();
    const activeSubs = db
      .select({
        id: subscriptions.id,
        name: subscriptions.name,
        provider: subscriptions.provider,
        currency: subscriptions.currency,
        originalAmountCents: subscriptions.originalAmountCents,
        amountCents: subscriptions.amountCents,
        autoRenew: subscriptions.autoRenew,
        trialEndDate: subscriptions.trialEndDate,
        billingCycle: subscriptions.billingCycle,
        startDate: subscriptions.startDate,
        nextBillingDate: subscriptions.nextBillingDate,
        status: subscriptions.status,
      })
      .from(subscriptions)
      .where(eq(subscriptions.status, "active"))
      .all();

    const dueReminders = calculateDueReminders({
      subscriptions: activeSubs,
      rules: settings.rules,
      currentDate,
      currentTime,
    });

    if (dueReminders.length === 0) {
      return {
        disabled: false,
        checkedDate: currentDate,
        checkedTime: currentTime,
        timeZone,
        dueCount: 0,
        channelResults: enabledChannels.map((channel) => ({
          channel,
          attempted: false,
          sentCount: 0,
          failedCount: 0,
        })),
      };
    }

    const sentDedupKeys = loadSentDedupKeys(currentDate);
    const channelResults: ChannelDispatchResult[] = [];

    for (const channel of enabledChannels) {
      const unsent = filterUnsentRemindersForChannel(dueReminders, channel, sentDedupKeys);
      if (unsent.length === 0) {
        channelResults.push({
          channel,
          attempted: false,
          sentCount: 0,
          failedCount: 0,
        });
        continue;
      }

      const message = formatReminderMessage(unsent);
      const outcome = await sendToChannel(channel, settings, message, options?.deps);
      const sentAtIso = new Date().toISOString();

      if (outcome.ok) {
        recordReminderBatchLogs(unsent, channel, "sent", "", sentAtIso);
        for (const item of unsent) {
          sentDedupKeys.add(
            buildReminderDedupKey(item.subscription.id, item.dueDate, item.leadDays, channel),
          );
        }
        channelResults.push({
          channel,
          attempted: true,
          sentCount: unsent.length,
          failedCount: 0,
        });
      } else {
        recordReminderBatchLogs(unsent, channel, "failed", outcome.error, sentAtIso);
        channelResults.push({
          channel,
          attempted: true,
          sentCount: 0,
          failedCount: unsent.length,
          errorMessage: outcome.error,
        });
      }
    }

    return {
      disabled: false,
      checkedDate: currentDate,
      checkedTime: currentTime,
      timeZone,
      dueCount: dueReminders.length,
      channelResults,
    };
  });
}

export type SendTestResult =
  | {
      ok: true;
      log: NotificationLogItem;
    }
  | {
      ok: false;
      status: 400 | 502;
      error: string;
      log?: NotificationLogItem;
    };

export async function sendTestNotification(
  channel: NotifyChannel,
  options?: {
    overrideConfig?: NotifySettingsPatch[NotifyChannel];
    now?: Date;
    deps?: ChannelDeliveryDeps;
  },
): Promise<SendTestResult> {
  const stored = readStoredNotifySettings();
  let candidateBase = stored;

  if (options?.overrideConfig !== undefined) {
    const merged = mergeNotifySettingsPatch(
      stored,
      { [channel]: options.overrideConfig },
      { validateEnabledChannels: false },
    );
    if (!merged.ok) {
      return { ok: false, status: 400, error: merged.error };
    }
    candidateBase = merged.data;
  }

  const { settings: effective } = applyEnvOverrides(candidateBase);
  const configCheck = validateChannelConfigForDelivery(channel, effective);
  if (!configCheck.ok) {
    return { ok: false, status: 400, error: configCheck.error };
  }

  const now = options?.now ?? new Date();
  const { date, time, timeZone } = getDateTimePartsInTz(now);
  const message = formatTestNotificationMessage(channel, `${date} ${time} (${timeZone})`);
  const outcome = await sendToChannel(channel, effective, message, options?.deps);

  const db = getDb();
  const inserted = db
    .insert(notificationLog)
    .values({
      subscriptionId: null,
      subscriptionName: "测试消息",
      eventType: "test",
      dueDate: date,
      leadDays: 0,
      channel,
      status: outcome.ok ? "sent" : "failed",
      errorMessage: outcome.ok ? "" : outcome.error,
      sentAt: now.toISOString(),
    })
    .returning()
    .get();

  const log: NotificationLogItem = {
    id: inserted.id,
    subscriptionId: inserted.subscriptionId,
    subscriptionName: inserted.subscriptionName,
    eventType: inserted.eventType,
    dueDate: inserted.dueDate,
    leadDays: inserted.leadDays,
    channel: inserted.channel,
    status: inserted.status,
    errorMessage: inserted.errorMessage,
    sentAt: inserted.sentAt,
  };

  if (!outcome.ok) {
    return {
      ok: false,
      status: 502,
      error: outcome.error,
      log,
    };
  }

  return { ok: true, log };
}
