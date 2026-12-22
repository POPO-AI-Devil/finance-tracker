import type { ChannelDeliveryDeps } from "./channels";
import { runNotificationCheck } from "./service";
import { getEffectiveNotifySettings, isNotifySchedulerDisabledByEnv } from "./settings";
import { getDateTimePartsInTz } from "./timezone";
import type { NotifyRunResult } from "./types";

export const NOTIFY_CHECK_INTERVAL_MS = 60 * 1000;

declare global {
  var __financeNotifySchedulerStarted: boolean | undefined;
  var __financeNotifyTimer: ReturnType<typeof setInterval> | undefined;
  var __financeNotifyStartupPromise: Promise<NotifyRunResult> | undefined;
  var __financeNotifyLastScheduledSlot: string | undefined;
}

export async function runScheduledNotifyTick(options?: {
  now?: Date;
  deps?: ChannelDeliveryDeps;
}): Promise<NotifyRunResult | null> {
  if (isNotifySchedulerDisabledByEnv()) {
    return null;
  }

  const now = options?.now ?? new Date();
  const { settings } = getEffectiveNotifySettings();
  const { date, time } = getDateTimePartsInTz(now);
  const slot = `${date}@${settings.rules.sendTime}`;

  if (time < settings.rules.sendTime) {
    return null;
  }
  if (globalThis.__financeNotifyLastScheduledSlot === slot) {
    return null;
  }

  globalThis.__financeNotifyLastScheduledSlot = slot;
  return runNotificationCheck({ now, deps: options?.deps });
}

export function startNotificationScheduler(): void {
  if (globalThis.__financeNotifySchedulerStarted) {
    return;
  }
  globalThis.__financeNotifySchedulerStarted = true;

  if (isNotifySchedulerDisabledByEnv()) {
    return;
  }

  const runStartupCatchup = async (): Promise<NotifyRunResult> => {
    const now = new Date();
    try {
      const { settings } = getEffectiveNotifySettings();
      const { date, time } = getDateTimePartsInTz(now);
      if (time >= settings.rules.sendTime) {
        globalThis.__financeNotifyLastScheduledSlot = `${date}@${settings.rules.sendTime}`;
      }
      return await runNotificationCheck({ now });
    } catch (err) {
      console.error("[notify] 启动补发检查失败:", err);
      const { date, time, timeZone } = getDateTimePartsInTz(now);
      return {
        disabled: false,
        checkedDate: date,
        checkedTime: time,
        timeZone,
        dueCount: 0,
        channelResults: [],
      };
    }
  };

  globalThis.__financeNotifyStartupPromise = runStartupCatchup();

  const timer = setInterval(() => {
    void runScheduledNotifyTick().catch((err) => {
      console.error("[notify] 定时提醒检查失败:", err);
    });
  }, NOTIFY_CHECK_INTERVAL_MS);
  timer.unref();
  globalThis.__financeNotifyTimer = timer;
}
