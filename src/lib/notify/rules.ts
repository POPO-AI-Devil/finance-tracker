import {
  diffCalendarDays,
  formatCentsToYuan,
  formatOriginalAmount,
  isValidDateString,
  resolveEffectiveNextBillingDate,
} from "@/lib/finance";
import type { ValidationResult } from "@/lib/validation";
import { shiftCalendarDate } from "./timezone";
import type {
  DueReminderItem,
  FormattedNotificationMessage,
  NotifyChannel,
  NotifyRulesConfig,
  ReminderSubscriptionInput,
} from "./types";

export const DEFAULT_LEAD_DAYS = [3] as const;
export const DEFAULT_TRIAL_ENABLED = true;
export const DEFAULT_SEND_TIME = "09:00";
export const MAX_LEAD_DAYS = 365;

export function parseLeadDaysInput(raw: unknown): ValidationResult<number[]> {
  let tokens: unknown[];
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { ok: false, error: "提前提醒天数不能为空，例如 7,3,1" };
    }
    tokens = trimmed
      .replace(/，/g, ",")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
  } else if (Array.isArray(raw)) {
    tokens = raw;
  } else {
    return { ok: false, error: "提前提醒天数格式无效，请使用数字或逗号分隔字符串（如 7,3,1）" };
  }

  if (tokens.length === 0) {
    return { ok: false, error: "请至少设置一个提前提醒天数" };
  }

  const parsedSet = new Set<number>();
  for (const token of tokens) {
    let num: number;
    if (typeof token === "number") {
      num = token;
    } else if (typeof token === "string" && /^\d+$/.test(token)) {
      num = Number(token);
    } else {
      return {
        ok: false,
        error: "提前提醒天数必须为 0~365 的整数，多个天数用逗号分隔（如 7,3,1）",
      };
    }

    if (!Number.isSafeInteger(num) || num < 0 || num > MAX_LEAD_DAYS) {
      return {
        ok: false,
        error: `提前提醒天数须在 0 到 ${MAX_LEAD_DAYS} 之间`,
      };
    }
    parsedSet.add(num);
  }

  return {
    ok: true,
    data: Array.from(parsedSet).sort((a, b) => b - a),
  };
}

export function normalizeSendTimeInput(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, error: "每日提醒时间格式无效，应为 HH:MM（如 09:00）" };
  }
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(trimmed);
  if (!match) {
    return { ok: false, error: "每日提醒时间格式无效，应为 HH:MM（如 09:00）" };
  }
  const hour = Number(match[1]);
  if (hour < 0 || hour > 23) {
    return { ok: false, error: "每日提醒时间小时必须在 00 到 23 之间" };
  }
  return {
    ok: true,
    data: `${String(hour).padStart(2, "0")}:${match[2]}`,
  };
}

export function buildReminderDedupKey(
  subscriptionId: number,
  dueDate: string,
  leadDays: number,
  channel: NotifyChannel,
): string {
  return `${subscriptionId}|${dueDate}|${leadDays}|${channel}`;
}

/**
 * Pure reminder calculator.
 * Determines which active, auto-renewing subscriptions should emit billing or trial-end
 * reminders at `(currentDate, currentTime)`, including catch-up for missed trigger days
 * whose `dueDate` has not yet passed (`dueDate >= currentDate`).
 */
export function calculateDueReminders(params: {
  subscriptions: ReminderSubscriptionInput[];
  rules: NotifyRulesConfig;
  currentDate: string;
  currentTime?: string;
}): DueReminderItem[] {
  const { subscriptions, rules, currentDate, currentTime = "23:59" } = params;
  if (!isValidDateString(currentDate)) {
    throw new Error(`Invalid currentDate: ${currentDate}`);
  }

  const normalizedLeads = Array.from(
    new Set(
      rules.leadDays.filter(
        (d) => Number.isSafeInteger(d) && d >= 0 && d <= MAX_LEAD_DAYS,
      ),
    ),
  ).sort((a, b) => b - a);

  if (normalizedLeads.length === 0) {
    return [];
  }

  const results: DueReminderItem[] = [];

  for (const sub of subscriptions) {
    if (sub.status !== "active") {
      continue;
    }
    // Subscriptions with autoRenew=false do not auto-charge on expiry.
    if (sub.autoRenew === false) {
      continue;
    }
    if (!isValidDateString(sub.startDate) || !isValidDateString(sub.nextBillingDate)) {
      continue;
    }

    const effectiveNextBillingDate = resolveEffectiveNextBillingDate(
      {
        startDate: sub.startDate,
        nextBillingDate: sub.nextBillingDate,
        billingCycle: sub.billingCycle,
        intervalMonths: sub.intervalMonths,
        billingAnchor: sub.billingAnchor,
        status: sub.status,
        autoRenew: sub.autoRenew,
        trialEndDate: sub.trialEndDate,
      },
      currentDate,
    );

    const candidates: Array<{ eventType: "billing" | "trial"; dueDate: string }> = [];

    const hasTrialEndDate =
      Boolean(sub.trialEndDate) && isValidDateString(sub.trialEndDate!);
    const trialActive = hasTrialEndDate && sub.trialEndDate! >= currentDate;

    if (rules.trialEnabled && trialActive) {
      candidates.push({ eventType: "trial", dueDate: sub.trialEndDate! });
    }

    // Only emit billing reminders outside the free trial window, and merge a charge
    // immediately following trial end (nextBillingDate - 1 day <= trialEndDate) into
    // the active trial reminder so both events do not fire separately.
    const insideTrialWindow =
      hasTrialEndDate &&
      isValidDateString(effectiveNextBillingDate) &&
      (effectiveNextBillingDate <= sub.trialEndDate! ||
        (rules.trialEnabled &&
          trialActive &&
          shiftCalendarDate(effectiveNextBillingDate, -1) <= sub.trialEndDate!));

    if (
      !insideTrialWindow &&
      isValidDateString(effectiveNextBillingDate) &&
      effectiveNextBillingDate >= currentDate
    ) {
      candidates.push({ eventType: "billing", dueDate: effectiveNextBillingDate });
    }

    for (const candidate of candidates) {
      const daysRemaining = diffCalendarDays(currentDate, candidate.dueDate);
      if (daysRemaining < 0) {
        continue;
      }

      const arrivedLeadDays: number[] = [];
      for (const lead of normalizedLeads) {
        if (lead < daysRemaining) {
          continue;
        }
        const scheduledDate = shiftCalendarDate(candidate.dueDate, -lead);
        const triggerReached =
          scheduledDate < currentDate ||
          (scheduledDate === currentDate && currentTime >= rules.sendTime);
        if (triggerReached) {
          arrivedLeadDays.push(lead);
        }
      }

      if (arrivedLeadDays.length === 0) {
        continue;
      }

      // Use the tightest/most recent arrived lead day so downtime spanning multiple
      // thresholds (e.g. both 7 and 3 missed) sends one reminder instead of duplicates.
      const chosenLeadDays = Math.min(...arrivedLeadDays);

      results.push({
        subscription: sub,
        eventType: candidate.eventType,
        dueDate: candidate.dueDate,
        leadDays: chosenLeadDays,
        daysRemaining,
        isCatchUp: daysRemaining < chosenLeadDays,
      });
    }
  }

  results.sort((a, b) => {
    if (a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    if (a.eventType !== b.eventType) {
      return a.eventType === "trial" ? -1 : 1;
    }
    return a.subscription.id - b.subscription.id;
  });

  return results;
}

export function filterUnsentRemindersForChannel(
  reminders: DueReminderItem[],
  channel: NotifyChannel,
  sentDedupKeys: ReadonlySet<string>,
): DueReminderItem[] {
  return reminders.filter(
    (item) =>
      !sentDedupKeys.has(
        buildReminderDedupKey(item.subscription.id, item.dueDate, item.leadDays, channel),
      ),
  );
}

export function formatAmountWithCny(sub: Pick<ReminderSubscriptionInput, "currency" | "originalAmountCents" | "amountCents">): string {
  const cnyText = formatCentsToYuan(sub.amountCents);
  if (sub.currency === "CNY") {
    return `${cnyText}（CNY）`;
  }
  const origText = formatOriginalAmount(sub.originalAmountCents, sub.currency);
  return `${sub.currency} ${origText}（人民币 ${cnyText}）`;
}

export function formatDaysRemainingLabel(daysRemaining: number): string {
  if (daysRemaining === 0) {
    return "今天（还剩 0 天）";
  }
  return `还剩 ${daysRemaining} 天`;
}

// The trial deadline is inclusive. A scheduled charge inside the trial is free.
function trialDates(item: DueReminderItem): string {
  const firstPaidDay = shiftCalendarDate(item.dueDate, 1);
  const billingDate = resolveEffectiveNextBillingDate(item.subscription, firstPaidDay);
  return `试用到期日：${item.dueDate}（${formatDaysRemainingLabel(item.daysRemaining)}），扣费日：${billingDate}`;
}

export function formatReminderMessage(
  reminders: DueReminderItem[],
): FormattedNotificationMessage {
  if (reminders.length === 0) {
    throw new Error("Cannot format empty reminder list");
  }

  if (reminders.length === 1) {
    const item = reminders[0];
    const sub = item.subscription;
    const providerLabel = sub.provider.trim() || "未填写";
    const amountLabel = formatAmountWithCny(sub);
    const remainingLabel = formatDaysRemainingLabel(item.daysRemaining);

    if (item.eventType === "trial") {
      return {
        title: `订阅试用到期提醒：${sub.name}`,
        text: [
          `[订阅试用到期提醒] ${sub.name}`,
          `订阅名称：${sub.name}`,
          `服务商：${providerLabel}`,
          `金额：${amountLabel}`,
          trialDates(item),
          "提示：试用即将结束，到期将开始扣费",
        ].join("\n"),
      };
    }

    return {
      title: `订阅扣费提醒：${sub.name}`,
      text: [
        `[订阅扣费提醒] ${sub.name}`,
        `订阅名称：${sub.name}`,
        `服务商：${providerLabel}`,
        `金额：${amountLabel}`,
        `扣费日：${item.dueDate}`,
        `距离扣费：${remainingLabel}`,
      ].join("\n"),
    };
  }

  const lines: string[] = [`[订阅提醒] 共有 ${reminders.length} 项即将扣费或试用到期的订阅：`, ""];
  reminders.forEach((item, index) => {
    const sub = item.subscription;
    const providerLabel = sub.provider.trim() || "未填写";
    const amountLabel = formatAmountWithCny(sub);
    const remainingLabel = formatDaysRemainingLabel(item.daysRemaining);
    const headerSuffix =
      item.eventType === "trial" ? "试用即将结束，到期将开始扣费" : "即将扣费";

    lines.push(`${index + 1}. ${sub.name}（${headerSuffix}）`);
    lines.push(`   服务商：${providerLabel}`);
    lines.push(`   金额：${amountLabel}`);
    lines.push(item.eventType === "trial" ? `   ${trialDates(item)}` : `   扣费日：${item.dueDate}（${remainingLabel}）`);
    if (index < reminders.length - 1) {
      lines.push("");
    }
  });

  return {
    title: `订阅提醒（共 ${reminders.length} 项）`,
    text: lines.join("\n"),
  };
}

export function formatTestNotificationMessage(
  channel: NotifyChannel,
  dateTimeLabel: string,
): FormattedNotificationMessage {
  const channelLabel =
    channel === "ntfy" ? "ntfy" : channel === "telegram" ? "Telegram Bot" : "邮件 (SMTP)";
  return {
    title: `个人记账本测试通知（${channelLabel}）`,
    text: [
      `这是一条来自 Finance Tracker 的 ${channelLabel} 测试消息。`,
      `发送时间：${dateTimeLabel}`,
      "如果您收到此消息，说明通知渠道配置正确，可以正常接收订阅扣费与试用到期提醒。",
    ].join("\n"),
  };
}
