import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, PUT } from "@/app/api/notify/settings/route";
import { POST } from "@/app/api/notify/test/route";
import { NotifySettingsSection } from "@/components/NotifySettingsSection";
import { getDb } from "@/db";
import { settings, subscriptions } from "@/db/schema";
import { sendEmailNotification, sendTelegramNotification } from "./channels";
import { resetNotifyTestRateLimit } from "./rate-limit";
import { runScheduledNotifyTick } from "./scheduler";
import { listNotificationLogs, runNotificationCheck, sendTestNotification } from "./service";
import { SETTING_KEYS, getPublicNotifySettings, readStoredNotifySettings, updateNotifySettings } from "./settings";

const publicTestLookup = async () => [{ address: "93.184.216.34", family: 4 as const }];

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
  resetNotifyTestRateLimit();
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
  expect(updateNotifySettings({ ntfy, telegram: { botToken: "123:bot-secret" },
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
  const result = await sendTestNotification("ntfy", { deps: { fetchImpl, lookup: publicTestLookup } });
  expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer env-secret" });
  expect(result.ok).toBe(false);
  expect(JSON.stringify([result, listNotificationLogs()])).not.toContain("env-secret");
  expect(updateNotifySettings({ email: { host: "other.invalid" } }).ok).toBe(false);
  expect((await sendTestNotification("ntfy", { overrideConfig: { serverUrl: "https://other.invalid" },
    deps: { fetchImpl, lookup: publicTestLookup } })).ok).toBe(false);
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
  const deps = { fetchImpl, lookup: publicTestLookup };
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
    { title: "标题", text: "正文" }, { fetchImpl, lookup: publicTestLookup });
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
    user: "sender", password: "secret", from, to }, { title: "标题", text: "正文" }, { createSmtpTransport, lookup: publicTestLookup });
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
  const deps = { fetchImpl, lookup: publicTestLookup };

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

it("warns on missing .notify-key, preserves ciphertexts when saving other rules, and replaces only refilled credentials", async () => {
  expect(updateNotifySettings({
    ntfy: { enabled: true, topic: "my-topic", token: "ntfy-secret" },
    telegram: { enabled: true, botToken: "123:tg-secret", chatId: "-100" },
    email: {
      enabled: false,
      host: "smtp.example.org",
      port: 587,
      user: "sender",
      password: "mail-secret",
      from: "sender@example.org",
      to: "user@example.org",
    },
  }).ok).toBe(true);

  const keyPath = join(directory, "test.db.notify-key");
  const backedUpKey = readFileSync(keyPath);

  const readSecretRows = () => {
    const rows = getDb().select().from(settings).all();
    return new Map(rows.map((r) => [r.key, r.value]));
  };

  const beforeMap = readSecretRows();
  const origNtfyCipher = beforeMap.get(SETTING_KEYS.ntfyToken)!;
  const origTgCipher = beforeMap.get(SETTING_KEYS.telegramBotToken)!;
  const origEmailCipher = beforeMap.get(SETTING_KEYS.emailPassword)!;
  expect(origNtfyCipher).toBeTruthy();
  expect(origTgCipher).toBeTruthy();
  expect(origEmailCipher).toBeTruthy();

  // Delete .notify-key and verify UI warning + API status + test/dispatch failures
  rmSync(keyPath);
  const missingKeyPublic = (await (await GET()).json()).settings;
  expect(missingKeyPublic).toMatchObject({
    ntfy: { tokenConfigured: false, tokenUnreadable: true, tokenDisplay: "无法解密" },
    telegram: { botTokenConfigured: false, botTokenUnreadable: true, botTokenDisplay: "无法解密" },
    email: { passwordConfigured: false, passwordUnreadable: true, passwordDisplay: "无法解密" },
  });

  const htmlAllMissing = renderToStaticMarkup(
    createElement(NotifySettingsSection, {
      initialState: { settings: missingKeyPublic, logs: [] },
    }),
  );
  expect(htmlAllMissing).toContain("密钥文件丢失，请重新填写以下凭据");
  expect(htmlAllMissing).toContain("ntfy（Token）");
  expect(htmlAllMissing).toContain("Telegram Bot（Bot Token）");
  expect(htmlAllMissing).toContain("邮件（SMTP 密码）");

  const fetchImpl = vi.fn<typeof fetch>();
  expect((await sendTestNotification("ntfy", { deps: { fetchImpl, lookup: publicTestLookup } })).ok).toBe(false);
  expect((await sendTestNotification("telegram", { deps: { fetchImpl, lookup: publicTestLookup } })).ok).toBe(false);
  expect(fetchImpl).not.toHaveBeenCalled();

  // Saving unrelated rules (and even blank token strings without clear flag) must preserve original ciphertexts
  const saveRulesRes = await PUT(
    new Request("http://localhost/api/notify/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rules: { leadDays: "7,3,1", sendTime: "10:30" },
        ntfy: { enabled: true, serverUrl: "https://ntfy.sh", topic: "my-topic", token: "" },
        telegram: { enabled: true, chatId: "-100" },
        email: { enabled: false, host: "smtp.example.org", port: "587", user: "sender", password: "" },
      }),
    }),
  );
  expect(saveRulesRes.status).toBe(200);
  const afterRulesBody = await saveRulesRes.json();
  expect(afterRulesBody.settings.rules).toEqual({
    leadDays: [7, 3, 1],
    trialEnabled: true,
    sendTime: "10:30",
  });

  const afterRulesMap = readSecretRows();
  expect(afterRulesMap.get(SETTING_KEYS.ntfyToken)).toBe(origNtfyCipher);
  expect(afterRulesMap.get(SETTING_KEYS.telegramBotToken)).toBe(origTgCipher);
  expect(afterRulesMap.get(SETTING_KEYS.emailPassword)).toBe(origEmailCipher);

  // While key is missing, changing serverUrl without refilling or clearing token must fail
  expect(updateNotifySettings({ ntfy: { serverUrl: "https://other.invalid" } }).ok).toBe(false);

  // Scheduled check with missing key logs failed and skips network dispatch, then succeeds once key is restored
  getDb().insert(subscriptions).values({
    name: "Key Test Sub",
    categoryId: 1,
    amountCents: 1000,
    originalAmountCents: 1000,
    billingCycle: "monthly",
    startDate: "2025-03-01",
    nextBillingDate: "2025-04-01",
    createdAt: "2025-03-01T00:00:00.000Z",
    updatedAt: "2025-03-01T00:00:00.000Z",
  }).run();
  const failedRun = await runNotificationCheck({
    now: new Date("2025-03-29T03:00:00Z"),
    deps: { fetchImpl },
  });
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(failedRun.channelResults.every((r) => r.failedCount > 0)).toBe(true);
  expect(listNotificationLogs()[0].errorMessage).toContain("密钥文件丢失");

  // Env override suppresses unreadable warning for that field while still preserving DB ciphertext on save
  vi.stubEnv("NOTIFY_NTFY_TOKEN", "env-override-token");
  const envPublic = (await (await GET()).json()).settings;
  expect(envPublic.ntfy).toMatchObject({ tokenConfigured: true, tokenUnreadable: false, tokenDisplay: "已设置" });
  expect(updateNotifySettings({ rules: { leadDays: [5] } }).ok).toBe(true);
  expect(readSecretRows().get(SETTING_KEYS.ntfyToken)).toBe(origNtfyCipher);
  vi.stubEnv("NOTIFY_NTFY_TOKEN", undefined);

  // Restoring the backed-up .notify-key recovers all preserved credentials and allows catch-up delivery
  writeFileSync(keyPath, backedUpKey);
  expect(readStoredNotifySettings()).toMatchObject({
    rules: { leadDays: [5], sendTime: "10:30" },
    ntfy: { token: "ntfy-secret" },
    telegram: { botToken: "123:tg-secret" },
    email: { password: "mail-secret" },
  });
  const okFetch = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ ok: true }));
  await runNotificationCheck({
    now: new Date("2025-03-30T03:00:00Z"),
    deps: { fetchImpl: okFetch, lookup: publicTestLookup },
  });
  expect(okFetch).toHaveBeenCalledTimes(2);

  // Delete .notify-key again, then refill ONLY Telegram Bot Token
  rmSync(keyPath);
  expect(updateNotifySettings({ telegram: { enabled: false } }).ok).toBe(true);
  // Cannot re-enable Telegram while botToken is unreadable without refilling
  expect(updateNotifySettings({ telegram: { enabled: true } }).ok).toBe(false);
  const refillTgRes = await PUT(
    new Request("http://localhost/api/notify/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        telegram: { enabled: true, botToken: "456:new-tg-secret" },
      }),
    }),
  );
  expect(refillTgRes.status).toBe(200);
  const afterTgBody = await refillTgRes.json();
  expect(afterTgBody.settings).toMatchObject({
    ntfy: { tokenConfigured: false, tokenUnreadable: true, tokenDisplay: "无法解密" },
    telegram: { botTokenConfigured: true, botTokenUnreadable: false, botTokenDisplay: "已设置" },
    email: { passwordConfigured: false, passwordUnreadable: true, passwordDisplay: "无法解密" },
  });
  const afterTgMap = readSecretRows();
  expect(afterTgMap.get(SETTING_KEYS.ntfyToken)).toBe(origNtfyCipher);
  expect(afterTgMap.get(SETTING_KEYS.emailPassword)).toBe(origEmailCipher);
  expect(afterTgMap.get(SETTING_KEYS.telegramBotToken)).not.toBe(origTgCipher);
  expect(readStoredNotifySettings().telegram.botToken).toBe("456:new-tg-secret");

  // UI banner now warns ONLY for ntfy and email, not Telegram
  const htmlPartialMissing = renderToStaticMarkup(
    createElement(NotifySettingsSection, {
      initialState: { settings: afterTgBody.settings, logs: [] },
    }),
  );
  expect(htmlPartialMissing).toContain("密钥文件丢失，请重新填写以下凭据");
  expect(htmlPartialMissing).toContain("ntfy（Token）");
  expect(htmlPartialMissing).toContain("邮件（SMTP 密码）");
  expect(htmlPartialMissing).not.toContain("Telegram Bot（Bot Token）");

  // Explicitly clear ntfy token and refill email password -> warning disappears completely
  const finishRes = await PUT(
    new Request("http://localhost/api/notify/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ntfy: { clearToken: true },
        email: { password: "new-mail-secret" },
      }),
    }),
  );
  expect(finishRes.status).toBe(200);
  const finishBody = await finishRes.json();
  expect(finishBody.settings).toMatchObject({
    ntfy: { tokenConfigured: false, tokenUnreadable: false, tokenDisplay: "未设置" },
    telegram: { botTokenConfigured: true, botTokenUnreadable: false, botTokenDisplay: "已设置" },
    email: { passwordConfigured: true, passwordUnreadable: false, passwordDisplay: "已设置" },
  });
  const htmlResolved = renderToStaticMarkup(
    createElement(NotifySettingsSection, {
      initialState: { settings: finishBody.settings, logs: [] },
    }),
  );
  expect(htmlResolved).not.toContain("密钥文件丢失，请重新填写以下凭据");
});
