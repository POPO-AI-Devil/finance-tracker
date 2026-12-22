export const NOTIFY_TEST_RATE_LIMIT_MAX = 10;
export const NOTIFY_TEST_RATE_LIMIT_WINDOW_MS = 60_000;

declare global {
  var __financeNotifyTestRateLimitTimestamps: number[] | undefined;
}

export type RateLimitCheckResult =
  | { allowed: true; remaining: number }
  | { allowed: false; remaining: 0; retryAfterSeconds: number };

export function consumeNotifyTestRateLimit(
  nowMs: number = Date.now(),
  options?: { max?: number; windowMs?: number },
): RateLimitCheckResult {
  const max = options?.max ?? NOTIFY_TEST_RATE_LIMIT_MAX;
  const windowMs = options?.windowMs ?? NOTIFY_TEST_RATE_LIMIT_WINDOW_MS;
  const cutoff = nowMs - windowMs;

  const existing = globalThis.__financeNotifyTestRateLimitTimestamps ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= max) {
    globalThis.__financeNotifyTestRateLimitTimestamps = active;
    const oldest = active[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  active.push(nowMs);
  globalThis.__financeNotifyTestRateLimitTimestamps = active;
  return { allowed: true, remaining: max - active.length };
}

export function resetNotifyTestRateLimit(): void {
  globalThis.__financeNotifyTestRateLimitTimestamps = [];
}
