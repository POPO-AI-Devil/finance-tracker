import { describe, expect, it } from "vitest";
import { checkWriteRequest, guardWriteRequest } from "./request-guard";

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
});
