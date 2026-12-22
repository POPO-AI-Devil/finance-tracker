import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, PUT } from "@/app/api/notify/settings/route";
import { POST } from "@/app/api/notify/test/route";
import { getDb } from "@/db";
import { settings, subscriptions } from "@/db/schema";
import { sendEmailNotification, sendTelegramNotification } from "./channels";
import { runScheduledNotifyTick } from "./scheduler";
import { listNotificationLogs, runNotificationCheck, sendTestNotification } from "./service";
import { getPublicNotifySettings, updateNotifySettings } from "./settings";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "notify-"));
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("NOTIFY_")) vi.stubEnv(key, undefined);
  }
  vi.stubEnv("FINANCE_DB_PATH", join(directory, "test.db"));
  vi.stubEnv("TZ", "Asia/Shanghai");
});

afterEach(() => {
  globalThis.__financeNotifyLastScheduledSlot = undefined;
  globalThis.__financeSqlite?.close();
  globalThis.__financeDb = undefined;
  globalThis.__financeSqlite = undefined;
  globalThis.__financeDbInitialized = false;
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

const ntfy = { enabled: true, topic: "private-topic", token: "stored-secret" };

it("guards both write routes, masks secrets and prioritizes environment settings", async () => {
  for (const handler of [PUT, POST]) {
    const response = await handler(new Request("http://localhost/api/notify", {
      method: "POST", headers: { origin: "https://outside.invalid", "Content-Type": "application/json" },
      body: "{}",
    }));
    expect(response.status).toBe(403);
  }
  expect(getPublicNotifySettings().rules).toEqual({ sendTime: "09:00", leadDays: [3], trialEnabled: true });
  expect(updateNotifySettings({ ntfy, telegram: { botToken: "bot-secret" },
    email: { host: "smtp.example.org", password: "mail-secret" } }).ok).toBe(true);
  expect(JSON.stringify(getDb().select().from(settings).all())).not.toContain("secret");
  expect(getPublicNotifySettings().ntfy.tokenConfigured).toBe(true);
  vi.stubEnv("NOTIFY_NTFY_TOKEN", "env-secret");
  vi.stubEnv("NOTIFY_LEAD_DAYS", "7,3,1");
  const response = await (await GET()).json();
  expect(JSON.stringify(response)).not.toContain("secret");
  expect(response.settings).toMatchObject({ rules: { leadDays: [7,3,1] },
    ntfy: { tokenDisplay: "已设置" }, telegram: { botTokenDisplay: "已设置" },
    email: { passwordDisplay: "已设置" } });
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("env-secret", { status: 401 }));
  const result = await sendTestNotification("ntfy", { deps: { fetchImpl } });
  expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer env-secret" });
  expect(result.ok).toBe(false);
  expect(JSON.stringify([result, listNotificationLogs()])).not.toContain("env-secret");
  expect(updateNotifySettings({ email: { host: "other.invalid" } }).ok).toBe(false);
  expect((await sendTestNotification("ntfy", { overrideConfig: { serverUrl: "https://other.invalid" },
    deps: { fetchImpl } })).ok).toBe(false);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it("batches by channel, retries failures, and deduplicates concurrent catch-up and daily ticks", async () => {
  expect(updateNotifySettings({ ntfy, rules: { leadDays: "7,3,1" } }).ok).toBe(true);
  const sub = { categoryId: 1, amountCents: 1200, billingCycle: "monthly" as const,
    startDate: "2025-01-01", nextBillingDate: "2025-02-01", createdAt: "", updatedAt: "" };
  getDb().insert(subscriptions).values(["音乐", "视频"].map(name => ({ ...sub, name }))).run();
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockImplementation(async () => Response.json({ ok: true }));
  const deps = { fetchImpl };
  const options = { now: new Date("2025-01-30T00:59:00Z"), deps };
  expect(await runScheduledNotifyTick(options)).toBeNull();
  await Promise.all(Array.from({ length: 3 }, () => runNotificationCheck(options)));
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  const [url, init] = fetchImpl.mock.calls[1];
  expect(url).toBe("https://ntfy.sh");
  expect(init?.method).toBe("POST");
  const payload = JSON.parse(String(init?.body));
  expect(payload.topic).toBe(ntfy.topic);
  expect(payload.message).toMatch(/音乐.*视频/s);
  expect(listNotificationLogs().map(row => row.status)).toEqual(["sent","sent","failed","failed"]);
  expect(listNotificationLogs()[0].leadDays).toBe(3);
  expect(updateNotifySettings({ telegram: { enabled: true, chatId: "-99", botToken: "123:test" } }).ok).toBe(true);
  await runNotificationCheck(options);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  expect(fetchImpl.mock.calls[2][0]).toContain("telegram.org");
  const tomorrow = { now: new Date("2025-01-31T01:00:00Z"), deps };
  await runScheduledNotifyTick(tomorrow);
  expect(await runScheduledNotifyTick(tomorrow)).toBeNull();
  expect(fetchImpl).toHaveBeenCalledTimes(5);
  expect(listNotificationLogs()[0].leadDays).toBe(1);
});

it("constructs Telegram requests and handles API-level errors", async () => {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: false, description: "403" }));
  const result = await sendTelegramNotification({ enabled: true, botToken: "123:test", chatId: "-99" },
    { title: "标题", text: "正文" }, { fetchImpl });
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe("https://api.telegram.org/bot123:test/sendMessage");
  expect(JSON.parse(String(init?.body))).toMatchObject({ chat_id: "-99", text: "正文" });
  expect(result.ok).toBe(false);
});

it("uses SMTP credentials and sends a plain text message", async () => {
  const sendMail = vi.fn().mockResolvedValue({});
  const createSmtpTransport = vi.fn(() => ({ sendMail }));
  const from = "sender@example.org", to = "recipient@example.org";
  const result = await sendEmailNotification({ enabled: true, host: "smtp.example.org", port: 465,
    user: "sender", password: "secret", from, to }, { title: "标题", text: "正文" }, { createSmtpTransport });
  expect(result.ok).toBe(true);
  expect(createSmtpTransport).toHaveBeenCalledWith(expect.objectContaining({
    secure: true, port: 465, host: "smtp.example.org", auth: { user: "sender", pass: "secret" },
  }));
  expect(sendMail).toHaveBeenCalledWith({ from, to, subject: "标题", text: "正文" });
});

it("does not duplicate billing alert after merged trial+1-day reminder, but catches up if trial was missed", async () => {
  expect(updateNotifySettings({ ntfy, rules: { leadDays: [3], trialEnabled: true, sendTime: "09:00" } }).ok).toBe(true);
  const nowIso = "2025-03-01T00:00:00.000Z";
  getDb().insert(subscriptions).values({
    name: "Pro Tool",
    categoryId: 1,
    amountCents: 2900,
    originalAmountCents: 2900,
    billingCycle: "monthly",
    startDate: "2025-03-01",
    trialEndDate: "2025-03-08",
    nextBillingDate: "2025-03-09",
    createdAt: nowIso,
    updatedAt: nowIso,
  }).run();

  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ ok: true }));
  const deps = { fetchImpl };

  // 2025-03-05 09:00 Asia/Shanghai (01:00Z): sends single merged trial reminder
  await runNotificationCheck({ now: new Date("2025-03-05T01:00:00Z"), deps });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
  expect(payload.message).toContain("试用到期日：2025-03-08（还剩 3 天），扣费日：2025-03-09");

  // 2025-03-06 and 2025-03-09: must not emit a duplicate billing reminder
  await runNotificationCheck({ now: new Date("2025-03-06T01:00:00Z"), deps });
  await runNotificationCheck({ now: new Date("2025-03-09T01:00:00Z"), deps });
  expect(fetchImpl).toHaveBeenCalledTimes(1);

  // If a second subscription missed the entire trial window (downtime), catch-up fires on 2025-03-09
  getDb().insert(subscriptions).values({
    name: "Missed Trial Tool",
    categoryId: 1,
    amountCents: 1900,
    originalAmountCents: 1900,
    billingCycle: "monthly",
    startDate: "2025-03-01",
    trialEndDate: "2025-03-08",
    nextBillingDate: "2025-03-09",
    createdAt: nowIso,
    updatedAt: nowIso,
  }).run();
  await runNotificationCheck({ now: new Date("2025-03-09T01:00:00Z"), deps });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  const catchUpPayload = JSON.parse(String(fetchImpl.mock.calls[1][1]?.body));
  expect(catchUpPayload.message).toContain("Missed Trial Tool");
  expect(catchUpPayload.message).not.toContain("Pro Tool");
});
