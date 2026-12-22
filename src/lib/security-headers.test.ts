import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig, { buildContentSecurityPolicy } from "../../next.config";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Next.js security headers and CSP configuration", () => {
  it("configures security headers for /:path* and Cache-Control: no-store for /api/:path*", async () => {
    const headerRules = await nextConfig.headers?.();
    expect(headerRules).toBeDefined();

    const globalRule = headerRules?.find((r) => r.source === "/:path*");
    expect(globalRule).toBeDefined();
    const globalMap = new Map(globalRule?.headers.map((h) => [h.key, h.value]));

    expect(globalMap.get("X-Content-Type-Options")).toBe("nosniff");
    expect(globalMap.get("X-Frame-Options")).toBe("DENY");
    expect(globalMap.get("Referrer-Policy")).toBe("same-origin");
    expect(globalMap.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");

    const csp = globalMap.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).not.toContain("upgrade-insecure-requests");

    const apiRule = headerRules?.find((r) => r.source === "/api/:path*");
    expect(apiRule).toBeDefined();
    const apiMap = new Map(apiRule?.headers.map((h) => [h.key, h.value]));
    expect(apiMap.get("Cache-Control")).toBe("no-store");
  });

  it("includes unsafe-eval only in development CSP", () => {
    const devCsp = buildContentSecurityPolicy(true);
    const prodCsp = buildContentSecurityPolicy(false);

    expect(devCsp).toContain("'unsafe-eval'");
    expect(prodCsp).not.toContain("'unsafe-eval'");
    expect(prodCsp).toContain("frame-ancestors 'none'");
    expect(prodCsp).toContain("object-src 'none'");
    expect(prodCsp).toContain("base-uri 'self'");
    expect(prodCsp).not.toContain("upgrade-insecure-requests");
  });
});
