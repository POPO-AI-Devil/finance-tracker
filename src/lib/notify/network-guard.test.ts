import http from "node:http";
import { describe, expect, it } from "vitest";
import {
  NotifyNetworkGuardError,
  classifyIpAddress,
  isNonStandardIpNotation,
  isPrivateNetworkAllowed,
  pinnedFetch,
  resolveAndValidateHttpTarget,
  resolveAndValidateSmtpTarget,
  validateNtfyServerUrlPolicy,
  validateSmtpHostPolicy,
} from "./network-guard";

describe("notify network-guard", () => {
  it("hard-blocks cloud metadata, link-local, unspecified, multicast, reserved, and mapped IPs", () => {
    const hardBlockedIps = [
      "169.254.169.254",
      "169.254.0.1",
      "100.100.100.200",
      "0.0.0.0",
      "0.1.2.3",
      "224.0.0.1",
      "239.255.255.250",
      "240.0.0.1",
      "255.255.255.255",
      "192.0.2.1",
      "198.51.100.1",
      "203.0.113.1",
      "198.18.0.1",
      "::",
      "::169.254.169.254",
      "::ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "0:0:0:0:0:ffff:100.100.100.200",
      "fe80::1",
      "febf::1",
      "ff02::1",
      "fd00:ec2::254",
      "64:ff9b::169.254.169.254",
      "2002:a9fe:a9fe::1",
      "2001:db8::1",
    ];

    for (const ip of hardBlockedIps) {
      expect(classifyIpAddress(ip), ip).toBe("hard_blocked");
      expect(
        validateNtfyServerUrlPolicy(`https://[${ip}]`, "https://ntfy.sh", {
          NOTIFY_ALLOW_PRIVATE_NETWORKS: "true",
          NOTIFY_ALLOWED_HOSTS: ip,
        }).ok,
        `ntfy should hard-block ${ip}`,
      ).toBe(false);
      expect(
        validateSmtpHostPolicy(ip, {
          NOTIFY_ALLOW_PRIVATE_NETWORKS: "true",
          NOTIFY_ALLOWED_HOSTS: ip,
        }).ok,
        `smtp should hard-block ${ip}`,
      ).toBe(false);
    }

    for (const metaHost of [
      "metadata.google.internal",
      "metadata.google.internal.",
      "sub.metadata.google.internal",
      "metadata.goog",
      "METADATA.GOOG",
    ]) {
      expect(
        validateNtfyServerUrlPolicy(`https://${metaHost}`, "https://ntfy.sh", {
          NOTIFY_ALLOW_PRIVATE_NETWORKS: "true",
          NOTIFY_ALLOWED_HOSTS: metaHost,
        }).ok,
        metaHost,
      ).toBe(false);
      expect(
        validateSmtpHostPolicy(metaHost, {
          NOTIFY_ALLOW_PRIVATE_NETWORKS: "true",
          NOTIFY_ALLOWED_HOSTS: metaHost,
        }).ok,
        metaHost,
      ).toBe(false);
    }
  });

  it("rejects non-standard integer, octal, hex, shorthand IP, and zoneId notations in all modes", () => {
    const nonStandardHosts = [
      "2130706433",
      "2852039166",
      "0",
      "0177.0.0.1",
      "0251.0376.0251.0376",
      "127.00.0.1",
      "127.1",
      "127.0.1",
      "0x7f000001",
      "0x7f.0.0.1",
      "0xa9fea9fe",
      "127.0.0.1.",
      "fe80::1%eth0",
    ];

    for (const host of nonStandardHosts) {
      expect(isNonStandardIpNotation(host), host).toBe(true);
      expect(
        validateNtfyServerUrlPolicy(`http://${host}:8080`, "https://ntfy.sh", {
          NOTIFY_ALLOW_PRIVATE_NETWORKS: "true",
          NOTIFY_NTFY_ALLOW_HTTP: "true",
        }).ok,
        `ntfy should reject ${host}`,
      ).toBe(false);
      expect(
        validateSmtpHostPolicy(host, {
          NOTIFY_ALLOW_PRIVATE_NETWORKS: "true",
        }).ok,
        `smtp should reject ${host}`,
      ).toBe(false);
    }

    // Tab / control char smuggling & percent-encoded hostname smuggling
    expect(validateNtfyServerUrlPolicy("http://169.254\t.169.254", "https://ntfy.sh").ok).toBe(false);
    expect(validateNtfyServerUrlPolicy("http:127.0.0.1", "https://ntfy.sh").ok).toBe(false);
    expect(validateNtfyServerUrlPolicy("http://0x7f%2e0%2e0%2e1", "https://ntfy.sh").ok).toBe(false);
    expect(validateNtfyServerUrlPolicy("http://0251%2e0376%2e0251%2e0376", "https://ntfy.sh").ok).toBe(false);
    expect(validateSmtpHostPolicy("0x7f%2e0%2e0%2e1").ok).toBe(false);
  });

  it("derives NOTIFY_ALLOW_PRIVATE_NETWORKS default from ALLOWED_ORIGINS and honors NOTIFY_ALLOWED_HOSTS", async () => {
    expect(isPrivateNetworkAllowed({})).toBe(true);
    expect(isPrivateNetworkAllowed({ ALLOWED_ORIGINS: "https://money.example.com" })).toBe(false);
    expect(
      isPrivateNetworkAllowed({
        ALLOWED_ORIGINS: "https://money.example.com",
        NOTIFY_ALLOW_PRIVATE_NETWORKS: "true",
      }),
    ).toBe(true);
    expect(
      isPrivateNetworkAllowed({
        ALLOWED_ORIGINS: "",
        NOTIFY_ALLOW_PRIVATE_NETWORKS: "false",
      }),
    ).toBe(false);

    // Local dev (no ALLOWED_ORIGINS): allows RFC1918/ULA/loopback over http
    expect(
      validateNtfyServerUrlPolicy("http://192.168.1.20:8080", "https://ntfy.sh", {}).ok,
    ).toBe(true);
    expect(validateSmtpHostPolicy("127.0.0.1", {}).ok).toBe(true);
    expect(validateSmtpHostPolicy("fd00::10", {}).ok).toBe(true);

    // Public proxy (ALLOWED_ORIGINS set): blocks private/loopback unless allowlisted
    const prodEnv = { ALLOWED_ORIGINS: "https://money.example.com" };
    expect(
      validateNtfyServerUrlPolicy("http://192.168.1.20:8080", "https://ntfy.sh", prodEnv).ok,
    ).toBe(false);
    expect(validateSmtpHostPolicy("localhost", prodEnv).ok).toBe(false);
    expect(validateSmtpHostPolicy("::1", prodEnv).ok).toBe(false);

    // Allowlisted private host works even with NOTIFY_ALLOW_PRIVATE_NETWORKS=false
    const allowlistedEnv = {
      NOTIFY_ALLOW_PRIVATE_NETWORKS: "false",
      NOTIFY_ALLOWED_HOSTS: "ntfy.lan, 192.168.1.20, [fd00::10]",
    };
    expect(
      validateNtfyServerUrlPolicy("http://192.168.1.20:8080", "https://ntfy.sh", allowlistedEnv).ok,
    ).toBe(true);
    expect(validateSmtpHostPolicy("fd00::10", allowlistedEnv).ok).toBe(true);

    const lanLookup = async () => [{ address: "10.0.0.5", family: 4 as const }];
    await expect(
      resolveAndValidateHttpTarget("http://ntfy.lan:8080", {
        env: allowlistedEnv,
        lookup: lanLookup,
      }),
    ).resolves.toMatchObject({
      bareHost: "ntfy.lan",
      addresses: [{ address: "10.0.0.5", family: 4 }],
    });

    // Allowlisted host still cannot resolve to hard-blocked metadata IP
    await expect(
      resolveAndValidateHttpTarget("https://ntfy.lan", {
        env: allowlistedEnv,
        lookup: async () => [{ address: "169.254.169.254", family: 4 }],
      }),
    ).rejects.toThrow(NotifyNetworkGuardError);
  });

  it("enforces HTTPS on public non-allowlisted ntfy hosts unless NOTIFY_NTFY_ALLOW_HTTP=true", async () => {
    const publicLookup = async () => [{ address: "93.184.216.34", family: 4 as const }];

    expect(validateNtfyServerUrlPolicy("http://93.184.216.34", "https://ntfy.sh", {}).ok).toBe(false);
    expect(
      validateNtfyServerUrlPolicy("http://93.184.216.34", "https://ntfy.sh", {
        NOTIFY_NTFY_ALLOW_HTTP: "true",
      }).ok,
    ).toBe(true);

    await expect(
      resolveAndValidateHttpTarget("http://ntfy.example.org", {
        env: {},
        lookup: publicLookup,
      }),
    ).rejects.toThrow(NotifyNetworkGuardError);

    await expect(
      resolveAndValidateHttpTarget("https://ntfy.example.org", {
        env: {},
        lookup: publicLookup,
      }),
    ).resolves.toMatchObject({
      addresses: [{ address: "93.184.216.34", family: 4 }],
    });

    await expect(
      resolveAndValidateHttpTarget("http://ntfy.example.org", {
        env: { NOTIFY_NTFY_ALLOW_HTTP: "true" },
        lookup: publicLookup,
      }),
    ).resolves.toMatchObject({
      addresses: [{ address: "93.184.216.34", family: 4 }],
    });

    await expect(
      resolveAndValidateHttpTarget("http://ntfy.example.org", {
        env: { NOTIFY_ALLOWED_HOSTS: "ntfy.example.org" },
        lookup: publicLookup,
      }),
    ).resolves.toMatchObject({
      addresses: [{ address: "93.184.216.34", family: 4 }],
    });
  });

  it("validates all DNS A/AAAA records including IPv4-mapped IPv6 and prevents DNS rebinding + redirects", async () => {
    // Mixed DNS response containing one public and one mapped private/metadata IP must fail
    await expect(
      resolveAndValidateSmtpTarget("dual.example.org", {
        env: { NOTIFY_ALLOW_PRIVATE_NETWORKS: "false" },
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "::ffff:127.0.0.1", family: 6 },
        ],
      }),
    ).rejects.toThrow(NotifyNetworkGuardError);

    await expect(
      resolveAndValidateHttpTarget("https://dual.example.org", {
        env: { NOTIFY_ALLOW_PRIVATE_NETWORKS: "true" },
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "::ffff:169.254.169.254", family: 6 },
        ],
      }),
    ).rejects.toThrow(NotifyNetworkGuardError);

    // DNS pinning test: lookup called once during validation; pinnedFetch connects strictly to pinned IP
    // even for an unresolvable hostname, and blocks HTTP 302 redirects.
    const server = http.createServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, host: req.headers.host }));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Unexpected address");

      let dnsCalls = 0;
      const rebindLookup = async () => {
        dnsCalls += 1;
        if (dnsCalls === 1) {
          return [{ address: "127.0.0.1", family: 4 as const }];
        }
        // Subsequent DNS lookup would return metadata IP (simulating DNS rebinding)
        return [{ address: "169.254.169.254", family: 4 as const }];
      };

      const target = await resolveAndValidateHttpTarget(
        `http://rebind.invalid:${addr.port}/push`,
        {
          env: { NOTIFY_ALLOW_PRIVATE_NETWORKS: "true" },
          lookup: rebindLookup,
        },
      );
      expect(dnsCalls).toBe(1);

      const okRes = await pinnedFetch(
        target.url,
        { method: "POST", body: "{}" },
        target.addresses,
      );
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({
        ok: true,
        host: `rebind.invalid:${addr.port}`,
      });
      // Rebinding lookup was never called a second time
      expect(dnsCalls).toBe(1);

      await expect(
        pinnedFetch(
          `http://rebind.invalid:${addr.port}/redirect`,
          { method: "POST", body: "{}" },
          target.addresses,
        ),
      ).rejects.toThrow(/重定向/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("aborts stalled response body on AbortSignal.timeout without hanging and checks allLoopback strictly by resolved IPs", async () => {
    // 1. Regression test: server writes 200 headers and partial body, never calling res.end().
    // AbortSignal.timeout must abort body reading promptly without hanging.
    const sockets = new Set<import("node:net").Socket>();
    const stalledServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"partial":');
    });
    stalledServer.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => stalledServer.listen(0, "127.0.0.1", resolve));

    try {
      const addr = stalledServer.address();
      if (!addr || typeof addr === "string") throw new Error("Unexpected address");

      const res = await pinnedFetch(
        `http://127.0.0.1:${addr.port}/stalled`,
        { method: "POST", body: "{}", signal: AbortSignal.timeout(150) },
        [{ address: "127.0.0.1", family: 4 }],
      );
      expect(res.status).toBe(200);

      const reader = res.body!.getReader();
      try {
        await expect(
          (async () => {
            while (true) {
              const { done } = await reader.read();
              if (done) break;
            }
          })(),
        ).rejects.toThrow();
      } finally {
        reader.releaseLock();
      }
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => stalledServer.close(() => resolve()));
    }

    // 2. resolveAndValidateSmtpTarget allLoopback must rely strictly on resolved IPs, not hostname string
    const spoofedLocalhost = await resolveAndValidateSmtpTarget("fake.localhost", {
      env: {},
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    expect(spoofedLocalhost.allLoopback).toBe(false);

    const realLocalhost = await resolveAndValidateSmtpTarget("localhost", {
      env: {},
      lookup: async () => [{ address: "127.0.0.1", family: 4 }],
    });
    expect(realLocalhost.allLoopback).toBe(true);
  });
});
