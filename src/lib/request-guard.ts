import { NextResponse } from "next/server";

export interface WriteRequestGuardOptions {
  /** Require `Content-Type: application/json` on write requests (default: true). */
  requireJsonContentType?: boolean;
}

export type WriteRequestGuardResult =
  | { ok: true }
  | { ok: false; status: 403 | 415; error: string };

const ALLOWED_SEC_FETCH_SITES = new Set(["same-origin", "none"]);

function validateHostValue(rawHost: string): string | null {
  const trimmed = rawHost.trim();
  if (!trimmed || /[\s,@/\\]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (parsed.username || parsed.password || parsed.pathname !== "/") {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function resolveRequestHost(request: Request): string | null {
  const hostHeader = request.headers.get("host");
  if (hostHeader !== null) {
    return validateHostValue(hostHeader);
  }
  try {
    const reqUrl = new URL(request.url);
    return reqUrl.host ? validateHostValue(reqUrl.host) : null;
  } catch {
    return null;
  }
}

/**
 * Validates same-origin and JSON Content-Type requirements for state-changing HTTP routes.
 * Rejects cross-site Fetch Metadata (`Sec-Fetch-Site`), mismatched `Origin` vs `Host`,
 * and non-JSON `Content-Type` payloads to prevent browser CSRF / CORS simple-request attacks.
 */
export function checkWriteRequest(
  request: Request,
  options: WriteRequestGuardOptions = {},
): WriteRequestGuardResult {
  const { requireJsonContentType = true } = options;

  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite !== null) {
    const normalized = secFetchSite.trim().toLowerCase();
    if (!ALLOWED_SEC_FETCH_SITES.has(normalized)) {
      return {
        ok: false,
        status: 403,
        error: "拒绝跨站请求（Sec-Fetch-Site 校验未通过）",
      };
    }
  }

  const originHeader = request.headers.get("origin");
  if (originHeader !== null) {
    const trimmedOrigin = originHeader.trim();
    if (!trimmedOrigin || trimmedOrigin.toLowerCase() === "null") {
      return {
        ok: false,
        status: 403,
        error: "拒绝无效来源请求（Origin 不合法）",
      };
    }

    let originUrl: URL;
    try {
      originUrl = new URL(trimmedOrigin);
    } catch {
      return {
        ok: false,
        status: 403,
        error: "拒绝无效来源请求（Origin 格式无效）",
      };
    }

    if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
      return {
        ok: false,
        status: 403,
        error: "拒绝非 HTTP/HTTPS 来源请求",
      };
    }

    const expectedHost = resolveRequestHost(request);
    if (!expectedHost) {
      return {
        ok: false,
        status: 403,
        error: "无法校验请求 Host 来源",
      };
    }

    const forwardedProto = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    if (
      forwardedProto &&
      (forwardedProto === "http" || forwardedProto === "https") &&
      originUrl.protocol !== `${forwardedProto}:`
    ) {
      return {
        ok: false,
        status: 403,
        error: "拒绝跨协议来源请求",
      };
    }

    let expectedOrigin: URL;
    try {
      expectedOrigin = new URL(`${originUrl.protocol}//${expectedHost}`);
    } catch {
      return {
        ok: false,
        status: 403,
        error: "请求 Host 头无效",
      };
    }

    if (originUrl.origin !== expectedOrigin.origin) {
      return {
        ok: false,
        status: 403,
        error: "拒绝跨源请求（Origin 与 Host 不一致）",
      };
    }
  }

  if (requireJsonContentType) {
    const contentType = request.headers.get("content-type");
    const mediaType = contentType?.split(";")[0]?.trim().toLowerCase();
    if (mediaType !== "application/json") {
      return {
        ok: false,
        status: 415,
        error: "写操作请求头 Content-Type 必须为 application/json",
      };
    }
  }

  return { ok: true };
}

/**
 * Convenience Next.js Route Handler guard: returns a 403/415 NextResponse when rejected, or null if allowed.
 */
export function guardWriteRequest(
  request: Request,
  options?: WriteRequestGuardOptions,
): NextResponse | null {
  const result = checkWriteRequest(request, options);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return null;
}
