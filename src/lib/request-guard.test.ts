import { afterEach, describe, expect, it, vi } from "vitest";
import { checkWriteRequest, guardWriteRequest, parseAllowedOrigins } from "./request-guard";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("write request CSRF and Content-Type guard", () => {
  it("allows same-origin and direct JSON requests", () => {
    expect(
      checkWriteRequest(
        new Request("http://127.0.0.1:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "http://127.0.0.1:3000",
            "Sec-Fetch-Site": "same-origin",
            "Content-Type": "application/json",
          },
          body: "{}",
        }),
      ),
    ).toEqual({ ok: true });

    expect(
      checkWriteRequest(
        new Request("http://localhost:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "localhost:3000",
            "Sec-Fetch-Site": "none",
            "Content-Type": "application/json; charset=utf-8",
          },
          body: "{}",
        }),
      ),
    ).toEqual({ ok: true });

    expect(
      checkWriteRequest(
        new Request("https://finance.example.com/api/backups", {
          method: "POST",
          headers: {
            Host: "finance.example.com:443",
            Origin: "https://finance.example.com",
            "Content-Type": "application/json",
          },
          body: "{}",
        }),
      ),
    ).toEqual({ ok: true });
  });

  it("rejects cross-site and mismatched Origin requests with 403", () => {
    for (const secFetchSite of ["cross-site", "same-site", ""]) {
      const res = checkWriteRequest(
        new Request("http://127.0.0.1:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            "Sec-Fetch-Site": secFetchSite,
            "Content-Type": "application/json",
          },
          body: "{}",
        }),
      );
      expect(res).toMatchObject({ ok: false, status: 403 });
    }

    for (const badOrigin of [
      "https://evil.example",
      "http://127.0.0.1:9999",
      "http://localhost:3000",
      "null",
      "file://local",
      "not-a-url",
    ]) {
      const res = checkWriteRequest(
        new Request("http://127.0.0.1:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: badOrigin,
            "Content-Type": "application/json",
          },
          body: "{}",
        }),
      );
      expect(res).toMatchObject({ ok: false, status: 403 });
    }

    const protoMismatch = checkWriteRequest(
      new Request("http://127.0.0.1:3000/api/backups", {
        method: "POST",
        headers: {
          Host: "finance.example.com",
          Origin: "http://finance.example.com",
          "X-Forwarded-Proto": "https",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(protoMismatch).toMatchObject({ ok: false, status: 403 });
  });

  it("rejects missing or non-JSON Content-Type with 415", () => {
    const noCt = guardWriteRequest(
      new Request("http://127.0.0.1:3000/api/backups", {
        method: "POST",
        headers: { Host: "127.0.0.1:3000" },
      }),
    );
    expect(noCt?.status).toBe(415);

    for (const ct of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      const blocked = guardWriteRequest(
        new Request("http://127.0.0.1:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "http://127.0.0.1:3000",
            "Content-Type": ct,
          },
          body: "{}",
        }),
      );
      expect(blocked?.status).toBe(415);
    }
  });

  it("allows configured ALLOWED_ORIGINS when reverse proxy rewrites Host, and never trusts X-Forwarded-Host", () => {
    vi.stubEnv(
      "ALLOWED_ORIGINS",
      " https://money.example.com , https://backup.example.com:8443/ , invalid-entry ",
    );
    expect(Array.from(parseAllowedOrigins())).toEqual([
      "https://money.example.com",
      "https://backup.example.com:8443",
    ]);

    // Reverse proxy rewrites Host to 127.0.0.1:3000 and terminates TLS
    expect(
      checkWriteRequest(
        new Request("http://127.0.0.1:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "https://money.example.com",
            "X-Forwarded-Proto": "http",
            "Sec-Fetch-Site": "same-origin",
            "Content-Type": "application/json",
          },
          body: "{}",
        }),
      ),
    ).toEqual({ ok: true });

    expect(
      checkWriteRequest(
        new Request("http://127.0.0.1:3000/api/backups", {
          method: "POST",
          headers: {
            Host: "127.0.0.1:3000",
            Origin: "https://backup.example.com:8443",
            "Content-Type": "application/json",
          },
          body: "{}",
        }),
      ),
    ).toEqual({ ok: true });

    // Unlisted Origin is rejected even when X-Forwarded-Host matches it
    const spoofedForwardedHost = checkWriteRequest(
      new Request("http://127.0.0.1:3000/api/backups", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          "X-Forwarded-Host": "evil.example",
          Origin: "https://evil.example",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(spoofedForwardedHost).toMatchObject({ ok: false, status: 403 });

    // Cross-site Sec-Fetch-Site is still blocked even if Origin is in ALLOWED_ORIGINS
    const crossSiteAllowedOrigin = checkWriteRequest(
      new Request("http://127.0.0.1:3000/api/backups", {
        method: "POST",
        headers: {
          Host: "127.0.0.1:3000",
          Origin: "https://money.example.com",
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(crossSiteAllowedOrigin).toMatchObject({ ok: false, status: 403 });
  });
});
