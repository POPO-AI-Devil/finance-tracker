import { expect, it } from "vitest";
import { calculateDueReminders, formatReminderMessage, parseLeadDaysInput } from "./rules";
import type { ReminderSubscriptionInput } from "./types";

const subscription: ReminderSubscriptionInput = {
  id: 1, name: "音乐", provider: "云端", currency: "USD", originalAmountCents: 199,
  amountCents: 1400, autoRenew: true, trialEndDate: null, billingCycle: "monthly",
  startDate: "2024-01-02", nextBillingDate: "2024-03-02", status: "active",
};

function due(currentDate: string, currentTime = "09:00", patch: Partial<ReminderSubscriptionInput> = {},
             leadDays = [3], trialEnabled = true) {
  return calculateDueReminders({
    subscriptions: [{ ...subscription, ...patch }], currentDate, currentTime,
    rules: { sendTime: "09:00", leadDays, trialEnabled },
  });
}

it("normalizes distinct thresholds and rejects invalid input", () => {
  expect(parseLeadDaysInput("3，1, 7,3")).toEqual({ ok: true, data: [7, 3, 1] });
  for (const value of ["", "-1", "1.5", [366]]) expect(parseLeadDaysInput(value).ok).toBe(false);
});

it("checks local time across leap day and rolls expired charges forward", () => {
  expect(due("2024-02-28", "08:59")).toEqual([]);
  expect(due("2024-02-28")[0]).toMatchObject({ daysRemaining: 3, isCatchUp: false });
  expect(due("2024-03-02", "09:00", {}, [0])[0].daysRemaining).toBe(0);
  expect(due("2024-03-03")).toEqual([]);
  expect(due("2024-03-30")[0].dueDate).toBe("2024-04-02");
});

it("catches up only the latest reached threshold even before today's send time", () => {
  expect(due("2024-03-01", "08:59", {}, [7,3,1])).toMatchObject([
    { leadDays: 3, daysRemaining: 1, isCatchUp: true },
  ]);
  expect(due("2024-03-01", "09:00", {}, [7,3,1])[0].leadDays).toBe(1);
});

it("distinguishes the inclusive trial deadline from the first paid charge", () => {
  const trial = { trialEndDate: "2024-03-02" };
  const items = due("2024-02-28", "09:00", trial);
  expect(items).toMatchObject([{ eventType: "trial" }]);
  const { text } = formatReminderMessage(items);
  for (const part of ["音乐", "云端", "试用即将结束，到期将开始扣费", "USD 1.99", "14.00",
    "试用到期日：2024-03-02", "还剩 3 天", "扣费日：2024-04-02"]) expect(text).toContain(part);
  expect(due("2024-02-28", "09:00", trial, [3], false)).toEqual([]);
});

it("ignores cancellation and non-renewal even during a trial", () => {
  for (const trialEndDate of [null, "2024-03-02"]) {
    expect(due("2024-02-28", "09:00", { trialEndDate, status: "cancelled" })).toEqual([]);
    expect(due("2024-02-28", "09:00", { trialEndDate, autoRenew: false })).toEqual([]);
  }
});
