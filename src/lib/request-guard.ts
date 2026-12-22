import { NextResponse } from "next/server";

export interface WriteRequestGuardOptions {
  /** Require `Content-Type: application/json` on write requests (default: true). */
  requireJsonContentType?: boolean;
  /** Optional override for allowed origins; defaults to `process.env.ALLOWED_ORIGINS`. */
  allowedOrigins?: string[];
}

export type WriteRequestGuardResult =
  | { ok: true }
  | { ok: false; status: 403 | 415; error: string };

const ALLOWED_SEC_FETCH_SITES = new Set(["same-origin", "none"]);

function normalizeAllowedOriginEntry(entry: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password ||
      (parsed.pathname !== "/" && parsed.pathname !== "") ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(
  raw: string | undefined = process.env.ALLOWED_ORIGINS,
): Set<string> {
  const origins = new Set<string>();
  if (!raw) {
    return origins;
  }
  for (const part of raw.split(",")) {
    const normalized = normalizeAllowedOriginEntry(part);
    if (normalized) {
      origins.add(normalized);
    }
  }
  return origins;
}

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

/**
 * Resolves the target host from the `Host` header (ignoring untrusted `X-Forwarded-Host`),
 * falling back to `request.url` only when synthetic `Request` objects omit `Host`.
 */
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
 * Rejects cross-site Fetch Metadata (`Sec-Fetch-Site`), mismatched `Origin` vs `Host`
 * (unless `Origin` matches `ALLOWED_ORIGINS`), and non-JSON `Content-Type` payloads.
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

    const allowedOrigins = options.allowedOrigins
      ? parseAllowedOrigins(options.allowedOrigins.join(","))
      : parseAllowedOrigins();

    if (!allowedOrigins.has(originUrl.origin)) {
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

export const DEFAULT_CSV_IMPORT_MAX_MB = 10;

export function getCsvImportMaxBytes(
  raw: string | undefined = process.env.CSV_IMPORT_MAX_MB ?? process.env.IMPORT_CSV_MAX_MB,
): number {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_CSV_IMPORT_MAX_MB * 1024 * 1024;
  }
  const mb = Number(trimmed);
  if (!Number.isFinite(mb) || mb <= 0 || mb > 1024) {
    return DEFAULT_CSV_IMPORT_MAX_MB * 1024 * 1024;
  }
  const bytes = Math.floor(mb * 1024 * 1024);
  return bytes >= 1 ? bytes : DEFAULT_CSV_IMPORT_MAX_MB * 1024 * 1024;
}

export type ReadJsonBodyResult =
  | { ok: true; empty: boolean; data: unknown }
  | { ok: false; status: 400 | 413; error: string };

function formatLimitLabel(maxBytes: number): string {
  if (maxBytes >= 1024 * 1024) {
    const mb = maxBytes / (1024 * 1024);
    return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(2)} MB`;
  }
  if (maxBytes >= 1024) {
    return `${Math.ceil(maxBytes / 1024)} KB`;
  }
  return `${maxBytes} B`;
}

export async function readJsonBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<ReadJsonBodyResult> {
  const limitLabel = formatLimitLabel(maxBytes);
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `请求体过大，最大允许 ${limitLabel}`,
      };
    }
  }

  if (!request.body) {
    return { ok: true, empty: true, data: undefined };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          status: 413,
          error: `请求体过大，最大允许 ${limitLabel}`,
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return { ok: true, empty: true, data: undefined };
  }

  const text = Buffer.concat(chunks, totalBytes).toString("utf-8").trim();
  if (!text) {
    return { ok: true, empty: true, data: undefined };
  }

  try {
    return { ok: true, empty: false, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "请求体不是有效的 JSON" };
  }
}

export function serverErrorResponse(
  scope: string,
  err: unknown,
  fallbackMessage = "服务器处理请求失败，请查看服务端日志",
): NextResponse {
  console.error(`[api:${scope}]`, err);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}
