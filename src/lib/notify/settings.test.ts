import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSecret, sealSecret } from "./secrets";
import {
  normalizeNtfyServerUrl,
  updateNotifySettings,
  validateChannelConfigForDelivery,
} from "./settings";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "notify-settings-"));
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("NOTIFY_") || key === "ALLOWED_ORIGINS") {
      vi.stubEnv(key, undefined);
    }
  }
  vi.stubEnv("FINANCE_DB_PATH", join(directory, "test.db"));
});

afterEach(() => {
  globalThis.__financeSqlite?.close();
  globalThis.__financeDb = undefined;
  globalThis.__financeSqlite = undefined;
  globalThis.__financeDbInitialized = false;
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("notify settings and secrets hardening", () => {
  it("tightens existing .notify-key permissions to 0o600 on load", () => {
    const cipher = sealSecret("notify.ntfy.token", "secret-val");
    const keyPath = join(directory, "test.db.notify-key");
    expect(statSync(keyPath).mode & 0o777).toBe(0o600);

    chmodSync(keyPath, 0o644);
    expect(statSync(keyPath).mode & 0o777).toBe(0o644);

    expect(openSecret("notify.ntfy.token", cipher)).toBe("secret-val");
    expect(statSync(keyPath).mode & 0o777).toBe(0o600);
  });

  it("enforces strict single email on from, comma-separated email validation on to, and Telegram bot token format", () => {
    expect(
      updateNotifySettings({
        email: {
          host: "smtp.example.org",
          from: "a@example.org, b@example.org",
        },
      }).ok,
    ).toBe(false);

    expect(
      updateNotifySettings({
        email: {
          host: "smtp.example.org",
          from: "Display Name <sender@example.org>",
        },
      }).ok,
    ).toBe(false);

    expect(
      updateNotifySettings({
        email: {
          host: "smtp.example.org",
          from: "sender@example.org",
          to: "one@example.org, ",
        },
      }).ok,
    ).toBe(false);

    expect(
      updateNotifySettings({
        email: {
          host: "smtp.example.org",
          from: "sender@example.org",
          to: "one@example.org, invalid-addr",
        },
      }).ok,
    ).toBe(false);

    expect(
      updateNotifySettings({
        email: {
          enabled: true,
          host: "smtp.example.org",
          port: 587,
          from: "sender@example.org",
          to: "one@example.org,two+tag@sub.example.com",
        },
      }).ok,
    ).toBe(true);

    // Telegram Bot Token format
    for (const badToken of ["bot-secret", "abc:123", "123:", "123:bad token", "123:bad/path"]) {
      expect(
        updateNotifySettings({
          telegram: { botToken: badToken },
        }).ok,
        badToken,
      ).toBe(false);
    }

    expect(
      updateNotifySettings({
        telegram: { enabled: true, chatId: "-100123", botToken: "123456:ABC_def-09" },
      }).ok,
    ).toBe(true);

    // Delivery validation catches env-injected invalid token
    vi.stubEnv("NOTIFY_TELEGRAM_BOT_TOKEN", "not-a-valid-token");
    expect(
      validateChannelConfigForDelivery("telegram", {
        rules: { leadDays: [3], trialEnabled: true, sendTime: "09:00" },
        ntfy: { enabled: false, serverUrl: "https://ntfy.sh", topic: "", token: "" },
        telegram: { enabled: true, botToken: "not-a-valid-token", chatId: "-100123" },
        email: {
          enabled: false,
          host: "",
          port: 587,
          user: "",
          password: "",
          from: "",
          to: "",
        },
      }).ok,
    ).toBe(false);
  });

  it("applies SSRF checks to ntfy serverUrl and SMTP host in settings", () => {
    expect(normalizeNtfyServerUrl("http://169.254.169.254").ok).toBe(false);
    expect(normalizeNtfyServerUrl("http://0177.0.0.1").ok).toBe(false);
    expect(normalizeNtfyServerUrl("http://8.8.8.8").ok).toBe(false);
    expect(normalizeNtfyServerUrl("http://192.168.1.50:8080").ok).toBe(true);

    vi.stubEnv("ALLOWED_ORIGINS", "https://money.example.com");
    expect(normalizeNtfyServerUrl("http://192.168.1.50:8080").ok).toBe(false);
    expect(updateNotifySettings({ email: { host: "127.0.0.1" } }).ok).toBe(false);

    vi.stubEnv("NOTIFY_ALLOWED_HOSTS", "192.168.1.50,smtp.lan");
    expect(normalizeNtfyServerUrl("http://192.168.1.50:8080").ok).toBe(true);
    expect(updateNotifySettings({ email: { host: "smtp.lan" } }).ok).toBe(true);
  });
});
