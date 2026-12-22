import http from "node:http";
import net from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getLogsApi } from "@/app/api/notify/logs/route";
import { GET as getSettingsApi } from "@/app/api/notify/settings/route";
import { POST as testNotifyApi } from "@/app/api/notify/test/route";
import {
  MAX_NOTIFY_RESPONSE_BYTES,
  buildSmtpTransportOptions,
  readResponseTextWithLimit,
  sendEmailNotification,
  sendNtfyNotification,
  sendTelegramNotification,
} from "./channels";
import { NOTIFY_TEST_RATE_LIMIT_MAX, resetNotifyTestRateLimit } from "./rate-limit";
import { listNotificationLogs, sendTestNotification } from "./service";

let directory: string;
const publicLookup = async () => [{ address: "93.184.216.34", family: 4 as const }];

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "notify-channels-"));
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("NOTIFY_") || key === "ALLOWED_ORIGINS") {
      vi.stubEnv(key, undefined);
    }
  }
  vi.stubEnv("FINANCE_DB_PATH", join(directory, "test.db"));
  resetNotifyTestRateLimit();
});

afterEach(() => {
  resetNotifyTestRateLimit();
  globalThis.__financeSqlite?.close();
  globalThis.__financeDb = undefined;
  globalThis.__financeSqlite = undefined;
  globalThis.__financeDbInitialized = false;
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("notify channels and API security hardening", () => {
  it("caps ntfy and Telegram response reading at 16 KB and cancels oversized streams", async () => {
    const makeOversizedResponse = (status: number) => {
      let sent = 0;
      const stats = { canceled: false, cancelCalls: 0, pullsAfterCancel: 0 };
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (stats.canceled) {
            stats.pullsAfterCancel += 1;
            controller.close();
            return;
          }
          if (sent > 128 * 1024) {
            controller.close();
            return;
          }
          const chunk = new Uint8Array(4096).fill(65);
          sent += chunk.byteLength;
          controller.enqueue(chunk);
        },
        cancel() {
          stats.canceled = true;
          stats.cancelCalls += 1;
        },
      });
      return { response: new Response(stream, { status }), stats };
    };

    const direct = makeOversizedResponse(200);
    const directRead = await readResponseTextWithLimit(
      direct.response,
      MAX_NOTIFY_RESPONSE_BYTES,
    );
    expect(directRead.truncated).toBe(true);
    expect(Buffer.byteLength(directRead.text, "utf8")).toBe(MAX_NOTIFY_RESPONSE_BYTES);
    expect(direct.stats.cancelCalls).toBe(1);
    expect(direct.stats.pullsAfterCancel).toBe(0);

    const ntfyMock = makeOversizedResponse(502);
    const ntfyFetch = vi.fn<typeof fetch>().mockResolvedValue(ntfyMock.response);
    const ntfyOutcome = await sendNtfyNotification(
      { enabled: true, serverUrl: "https://ntfy.sh", topic: "t", token: "secret-tok" },
      { title: "t", text: "b" },
      { fetchImpl: ntfyFetch, lookup: publicLookup },
    );
    expect(ntfyOutcome.ok).toBe(false);
    if (!ntfyOutcome.ok) {
      expect(ntfyOutcome.error).toContain("16 KB");
    }
    expect(ntfyMock.stats.cancelCalls).toBe(1);
    expect(ntfyMock.stats.pullsAfterCancel).toBe(0);

    const tgMock = makeOversizedResponse(200);
    const tgFetch = vi.fn<typeof fetch>().mockResolvedValue(tgMock.response);
    const tgOutcome = await sendTelegramNotification(
      { enabled: true, botToken: "123:tg-secret", chatId: "-99" },
      { title: "t", text: "b" },
      { fetchImpl: tgFetch, lookup: publicLookup },
    );
    expect(tgOutcome.ok).toBe(false);
    if (!tgOutcome.ok) {
      expect(tgOutcome.error).toContain("16 KB");
    }
    expect(tgMock.stats.cancelCalls).toBe(1);
    expect(tgMock.stats.pullsAfterCancel).toBe(0);
  });

  it("enforces STARTTLS requireTLS on port 587 for non-loopback hosts unless opted out", () => {
    const baseEmail = {
      enabled: true,
      host: "smtp.example.org",
      port: 587,
      user: "u",
      password: "p",
      from: "a@example.org",
      to: "b@example.org",
    };

    expect(buildSmtpTransportOptions(baseEmail)).toMatchObject({
      secure: false,
      requireTLS: true,
    });

    // Loopback hosts allow insecure local relays (e.g. MailHog)
    expect(buildSmtpTransportOptions({ ...baseEmail, host: "localhost" })).not.toHaveProperty(
      "requireTLS",
    );
    expect(buildSmtpTransportOptions({ ...baseEmail, host: "127.0.0.1" })).not.toHaveProperty(
      "requireTLS",
    );
    expect(buildSmtpTransportOptions({ ...baseEmail, host: "::1" })).not.toHaveProperty(
      "requireTLS",
    );

    // Port 465 uses implicit TLS
    expect(buildSmtpTransportOptions({ ...baseEmail, port: 465 })).toMatchObject({
      secure: true,
    });
    expect(buildSmtpTransportOptions({ ...baseEmail, port: 465 })).not.toHaveProperty(
      "requireTLS",
    );

    // NOTIFY_SMTP_ALLOW_INSECURE=true disables forced requireTLS on 587
    vi.stubEnv("NOTIFY_SMTP_ALLOW_INSECURE", "true");
    expect(buildSmtpTransportOptions(baseEmail)).not.toHaveProperty("requireTLS");
  });

  it("sanitizes secrets, remote HTML bodies, and low-level socket probe details from errors and logs", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("<html><body>Internal secret dump ntfy-token-123</body></html>", {
        status: 500,
      }),
    );

    const ntfyErr = await sendNtfyNotification(
      { enabled: true, serverUrl: "https://ntfy.sh", topic: "t", token: "ntfy-token-123" },
      { title: "t", text: "b" },
      { fetchImpl, lookup: publicLookup },
    );
    expect(ntfyErr).toEqual({ ok: false, error: "ntfy 请求失败（HTTP 500）" });

    const refusedErr = Object.assign(new Error("connect ECONNREFUSED 10.20.30.40:6379"), {
      code: "ECONNREFUSED",
    });
    const probeFetch = vi.fn<typeof fetch>().mockRejectedValue(refusedErr);
    const probeOutcome = await sendNtfyNotification(
      { enabled: true, serverUrl: "https://ntfy.sh", topic: "t", token: "ntfy-token-123" },
      { title: "t", text: "b" },
      { fetchImpl: probeFetch, lookup: publicLookup },
    );
    expect(probeOutcome.ok).toBe(false);
    if (!probeOutcome.ok) {
      expect(probeOutcome.error).not.toContain("10.20.30.40");
      expect(probeOutcome.error).not.toContain("6379");
      expect(probeOutcome.error).not.toContain("ntfy-token-123");
    }

    const tgErrorFetch = vi.fn<typeof fetch>().mockRejectedValue(
      new Error("request to https://api.telegram.org/bot999:my-tg-secret/sendMessage failed"),
    );
    const tgOutcome = await sendTelegramNotification(
      { enabled: true, botToken: "999:my-tg-secret", chatId: "-99" },
      { title: "t", text: "b" },
      { fetchImpl: tgErrorFetch, lookup: publicLookup },
    );
    expect(tgOutcome.ok).toBe(false);
    if (!tgOutcome.ok) {
      expect(tgOutcome.error).not.toContain("999:my-tg-secret");
      expect(tgOutcome.error).not.toContain("my-tg-secret");
    }

    const passB64 = Buffer.from("smtp-pass-secret", "utf8").toString("base64");
    const sendMail = vi.fn().mockRejectedValue(
      Object.assign(new Error(`Invalid login for smtp-pass-secret (${passB64}) on 10.0.0.9:25`), {
        code: "EAUTH",
        responseCode: 535,
      }),
    );
    const smtpTestRes = await sendTestNotification("email", {
      overrideConfig: {
        host: "smtp.example.org",
        port: 587,
        user: "u",
        password: "smtp-pass-secret",
        from: "a@example.org",
        to: "b@example.org",
      },
      deps: {
        createSmtpTransport: () => ({ sendMail }),
        lookup: publicLookup,
      },
    });
    expect(smtpTestRes.ok).toBe(false);
    const serialized = JSON.stringify([smtpTestRes, listNotificationLogs()]);
    expect(serialized).not.toContain("smtp-pass-secret");
    expect(serialized).not.toContain(passB64);
    expect(serialized).not.toContain("10.0.0.9");
    expect(serialized).not.toContain(":25");

    // End-to-end stalled response body timeout test through sendNtfyNotification + readResponseTextWithLimit
    const sockets = new Set<net.Socket>();
    const stalledServer = http.createServer((_req, res) => {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.write("partial-body-never-ends");
    });
    stalledServer.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => stalledServer.listen(0, "127.0.0.1", resolve));
    try {
      const addr = stalledServer.address();
      if (!addr || typeof addr === "string") throw new Error("Unexpected address");

      const stalledOutcome = await sendNtfyNotification(
        { enabled: true, serverUrl: `http://127.0.0.1:${addr.port}`, topic: "t", token: "" },
        { title: "t", text: "b" },
        { timeoutMs: 150 },
      );
      expect(stalledOutcome.ok).toBe(false);
      if (!stalledOutcome.ok) {
        expect(stalledOutcome.error).toContain("超时");
      }
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => stalledServer.close(() => resolve()));
    }
  });

  it("blocks SSRF via real pinnedFetch and pinned SMTP getSocket against local mock servers", async () => {
    const httpServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));

    const smtpServer = net.createServer((socket) => {
      socket.write("220 localhost ESMTP\r\n");
      socket.on("data", (buf) => {
        const line = buf.toString();
        if (line.includes("EHLO") || line.includes("HELO")) socket.write("250 OK\r\n");
        else if (line.includes("MAIL FROM")) socket.write("250 OK\r\n");
        else if (line.includes("RCPT TO")) socket.write("250 OK\r\n");
        else if (line.includes("DATA")) socket.write("354 End data\r\n");
        else if (line.includes("\r\n.\r\n")) socket.write("250 Queued\r\n");
        else if (line.includes("QUIT")) socket.end("221 Bye\r\n");
      });
    });
    await new Promise<void>((resolve) => smtpServer.listen(0, "127.0.0.1", resolve));

    try {
      const httpAddr = httpServer.address();
      const smtpAddr = smtpServer.address();
      if (!httpAddr || typeof httpAddr === "string" || !smtpAddr || typeof smtpAddr === "string") {
        throw new Error("Unexpected server address");
      }

      // When private networks are allowed, pinnedFetch connects to private IP
      const ntfyOk = await sendNtfyNotification(
        {
          enabled: true,
          serverUrl: `http://127.0.0.1:${httpAddr.port}`,
          topic: "local",
          token: "",
        },
        { title: "t", text: "b" },
      );
      expect(ntfyOk).toEqual({ ok: true });

      // Real nodemailer via pinned getSocket connects cleanly using custom lookup
      vi.stubEnv("NOTIFY_SMTP_ALLOW_INSECURE", "true");
      const smtpOk = await sendEmailNotification(
        {
          enabled: true,
          host: "smtp.local.invalid",
          port: smtpAddr.port,
          user: "",
          password: "",
          from: "a@example.org",
          to: "b@example.org",
        },
        { title: "t", text: "b" },
        { lookup: async () => [{ address: "127.0.0.1", family: 4 }] },
      );
      expect(smtpOk).toEqual({ ok: true });

      // With ALLOWED_ORIGINS set (public proxy mode), unsaved private config on /api/notify/test is rejected with 400
      vi.stubEnv("ALLOWED_ORIGINS", "https://money.example.com");
      const ssrfRes = await testNotifyApi(
        new Request("https://money.example.com/api/notify/test", {
          method: "POST",
          headers: {
            Origin: "https://money.example.com",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            channel: "ntfy",
            config: {
              serverUrl: `http://127.0.0.1:${httpAddr.port}`,
              topic: "local",
            },
          }),
        }),
      );
      expect(ssrfRes.status).toBe(400);
      expect(ssrfRes.headers.get("Cache-Control")).toBe("no-store");

      // Hard-blocked metadata URL on /api/notify/test is rejected even when private networks are allowed
      vi.stubEnv("ALLOWED_ORIGINS", undefined);
      const metaRes = await testNotifyApi(
        new Request("http://localhost:3000/api/notify/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            channel: "ntfy",
            config: {
              serverUrl: "http://169.254.169.254/latest",
              topic: "local",
            },
          }),
        }),
      );
      expect(metaRes.status).toBe(400);

      // Unsaved DNS-rebinding domain on /api/notify/test resolves to private IP in public mode -> blocked with 400
      vi.stubEnv("ALLOWED_ORIGINS", "https://money.example.com");
      const dnsBlockedRes = await sendTestNotification("ntfy", {
        overrideConfig: {
          serverUrl: "https://rebind-check.invalid",
          topic: "local",
        },
        deps: {
          lookup: async () => [{ address: "10.0.0.12", family: 4 }],
        },
      });
      expect(dnsBlockedRes).toMatchObject({ ok: false, status: 400 });
      expect(JSON.stringify(dnsBlockedRes)).not.toContain("10.0.0.12");
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await new Promise<void>((resolve) => smtpServer.close(() => resolve()));
    }
  });

  it("rate-limits /api/notify/test to 10 requests per minute and sets no-store on notify APIs", async () => {
    const settingsRes = await getSettingsApi();
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.headers.get("Cache-Control")).toBe("no-store");

    const logsRes = await getLogsApi(new Request("http://localhost/api/notify/logs?limit=10"));
    expect(logsRes.status).toBe(200);
    expect(logsRes.headers.get("Cache-Control")).toBe("no-store");

    for (let i = 0; i < NOTIFY_TEST_RATE_LIMIT_MAX; i += 1) {
      const res = await testNotifyApi(
        new Request("http://localhost/api/notify/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel: "ntfy" }),
        }),
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }

    const limitedRes = await testNotifyApi(
      new Request("http://localhost/api/notify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "ntfy" }),
      }),
    );
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("Retry-After")).toBeTruthy();
    expect(limitedRes.headers.get("Cache-Control")).toBe("no-store");

    // 500 errors on notify routes never leak internal DB paths
    resetNotifyTestRateLimit();
    const secretDbPath = join(directory, "secret-host-path", "db.sqlite");
    vi.stubEnv("FINANCE_DB_PATH", secretDbPath);
    // Point path to an impossible file path under a regular file to trigger DB open failure
    const blockerFile = join(directory, "not-a-dir");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(blockerFile, "x");
    vi.stubEnv("FINANCE_DB_PATH", join(blockerFile, "sub", "test.db"));

    const errLogsRes = await getLogsApi(new Request("http://localhost/api/notify/logs"));
    expect(errLogsRes.status).toBe(500);
    const errLogsText = await errLogsRes.text();
    expect(errLogsText).not.toContain(directory);
    expect(errLogsRes.headers.get("Cache-Control")).toBe("no-store");

    const errSettingsRes = await getSettingsApi();
    expect(errSettingsRes.status).toBe(500);
    expect(await errSettingsRes.text()).not.toContain(directory);

    const errTestRes = await testNotifyApi(
      new Request("http://localhost/api/notify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "ntfy" }),
      }),
    );
    expect(errTestRes.status).toBe(500);
    expect(await errTestRes.text()).not.toContain(directory);
  });
});
