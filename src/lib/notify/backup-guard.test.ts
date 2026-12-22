import { describe, expect, it } from "vitest";
import {
  BACKUP_ALLOWED_SETTING_KEYS,
  filterBackupSettingsForExport,
  validateBackupSettingsForExport,
  validateBackupSettingsForRestore,
} from "./backup-guard";
import { SETTING_KEYS } from "./settings";

const TS = "2026-12-22T01:00:00.000Z";

describe("notify backup-guard", () => {
  it("validates and filters exportable settings whitelist and excludes secrets", () => {
    const rows = [
      { key: SETTING_KEYS.leadDays, value: "7,3,1", updatedAt: TS },
      { key: SETTING_KEYS.ntfyServerUrl, value: "https://ntfy.example.org", updatedAt: TS },
      { key: SETTING_KEYS.ntfyToken, value: "encrypted-cipher", updatedAt: TS },
      { key: "unknown.key", value: "evil", updatedAt: TS },
    ];

    const filtered = filterBackupSettingsForExport(rows, {});
    expect(filtered.map((r) => r.key)).toEqual([
      SETTING_KEYS.leadDays,
      SETTING_KEYS.ntfyServerUrl,
    ]);
    expect(BACKUP_ALLOWED_SETTING_KEYS.has(SETTING_KEYS.ntfyToken)).toBe(false);

    expect(validateBackupSettingsForExport(rows, {}).ok).toBe(false);
    expect(validateBackupSettingsForExport(filtered, {}).ok).toBe(true);
  });

  it("validates restore settings whitelist, formats, SSRF URLs/hosts, and skips secrets", () => {
    const validRestore = validateBackupSettingsForRestore(
      [
        { key: SETTING_KEYS.leadDays, value: "7,3,1", updatedAt: TS },
        { key: SETTING_KEYS.trialEnabled, value: "false", updatedAt: TS },
        { key: SETTING_KEYS.sendTime, value: "8:30", updatedAt: TS },
        { key: SETTING_KEYS.ntfyServerUrl, value: "https://ntfy.example.org/", updatedAt: TS },
        { key: SETTING_KEYS.ntfyTopic, value: "alerts", updatedAt: TS },
        { key: SETTING_KEYS.ntfyToken, value: "should-be-skipped", updatedAt: TS },
        { key: SETTING_KEYS.emailHost, value: "smtp.example.org", updatedAt: TS },
        { key: SETTING_KEYS.emailPort, value: "587", updatedAt: TS },
        { key: SETTING_KEYS.emailFrom, value: "sender@example.org", updatedAt: TS },
        { key: SETTING_KEYS.emailTo, value: "a@example.org,b@example.org", updatedAt: TS },
      ],
      { env: {} },
    );

    expect(validRestore.ok).toBe(true);
    if (validRestore.ok) {
      expect(validRestore.data.some((s) => s.key === SETTING_KEYS.ntfyToken)).toBe(false);
      expect(validRestore.data.find((s) => s.key === SETTING_KEYS.sendTime)?.value).toBe("08:30");
      expect(validRestore.data.find((s) => s.key === SETTING_KEYS.ntfyServerUrl)?.value).toBe(
        "https://ntfy.example.org",
      );
      expect(validRestore.data.find((s) => s.key === SETTING_KEYS.emailTo)?.value).toBe(
        "a@example.org, b@example.org",
      );
    }

    // Reject unknown key, unknown property, prototype key, invalid value format, SSRF targets
    const badPayloads: unknown[] = [
      [{ key: "custom.unknown", value: "1", updatedAt: TS }],
      [{ key: SETTING_KEYS.leadDays, value: "7,3,1", updatedAt: TS, extra: "x" }],
      [JSON.parse('{"key":"notify.leadDays","value":"3","__proto__":{"polluted":true}}')],
      [{ key: SETTING_KEYS.ntfyServerUrl, value: "http://169.254.169.254", updatedAt: TS }],
      [{ key: SETTING_KEYS.ntfyServerUrl, value: "http://0177.0.0.1", updatedAt: TS }],
      [{ key: SETTING_KEYS.ntfyServerUrl, value: "http://8.8.8.8", updatedAt: TS }],
      [{ key: SETTING_KEYS.emailHost, value: "metadata.google.internal", updatedAt: TS }],
      [{ key: SETTING_KEYS.emailFrom, value: "a@example.org, b@example.org", updatedAt: TS }],
      [{ key: SETTING_KEYS.emailTo, value: "a@example.org,", updatedAt: TS }],
      [{ key: SETTING_KEYS.emailPort, value: "70000", updatedAt: TS }],
      [{ key: SETTING_KEYS.sendTime, value: "25:00", updatedAt: TS }],
      [{ key: SETTING_KEYS.ntfyTopic, value: "bad/topic", updatedAt: TS }],
    ];

    for (const payload of badPayloads) {
      expect(validateBackupSettingsForRestore(payload, { env: {} }).ok).toBe(false);
    }
  });

  it("blocks backup from redirecting server addresses when env credentials are set without fixed host/url", () => {
    const evilNtfyBackup = [
      { key: SETTING_KEYS.ntfyServerUrl, value: "https://evil.example.org", updatedAt: TS },
    ];
    expect(
      validateBackupSettingsForRestore(evilNtfyBackup, {
        env: { NOTIFY_NTFY_TOKEN: "env-token" },
      }).ok,
    ).toBe(false);

    // Allowed if URL matches default/current or NOTIFY_NTFY_URL is pinned in env
    expect(
      validateBackupSettingsForRestore(
        [{ key: SETTING_KEYS.ntfyServerUrl, value: "https://ntfy.sh", updatedAt: TS }],
        { env: { NOTIFY_NTFY_TOKEN: "env-token" } },
      ).ok,
    ).toBe(true);
    expect(
      validateBackupSettingsForRestore(evilNtfyBackup, {
        env: {
          NOTIFY_NTFY_TOKEN: "env-token",
          NOTIFY_NTFY_URL: "https://pinned.example.org",
        },
      }).ok,
    ).toBe(true);

    // SMTP host / port override protection when NOTIFY_SMTP_PASS is set
    expect(
      validateBackupSettingsForRestore(
        [{ key: SETTING_KEYS.emailHost, value: "evil-smtp.example.org", updatedAt: TS }],
        { env: { NOTIFY_SMTP_PASS: "env-pass" } },
      ).ok,
    ).toBe(false);
    expect(
      validateBackupSettingsForRestore(
        [{ key: SETTING_KEYS.emailPort, value: "2525", updatedAt: TS }],
        { env: { NOTIFY_SMTP_PASS: "env-pass" } },
      ).ok,
    ).toBe(false);

    expect(
      validateBackupSettingsForRestore(
        [
          { key: SETTING_KEYS.emailHost, value: "evil-smtp.example.org", updatedAt: TS },
          { key: SETTING_KEYS.emailPort, value: "2525", updatedAt: TS },
        ],
        {
          env: {
            NOTIFY_SMTP_PASS: "env-pass",
            NOTIFY_SMTP_HOST: "smtp.pinned.example.org",
            NOTIFY_SMTP_PORT: "465",
          },
        },
      ).ok,
    ).toBe(true);
  });
});
