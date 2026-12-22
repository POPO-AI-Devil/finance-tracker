import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPurchasesApiQuery,
  createPurchaseFilterCoordinator,
  validatePurchaseFilterInputs,
  type PurchaseFilterState,
} from "./purchase-filter-request";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("purchase filter request coordinator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores stale out-of-order responses and keeps the latest list", async () => {
    const pending: Array<{
      filters: PurchaseFilterState;
      signal: AbortSignal;
      deferred: ReturnType<typeof createDeferred<string[]>>;
    }> = [];

    let items = ["初始"];
    let loading = false;
    let error: string | null = null;

    const coordinator = createPurchaseFilterCoordinator<string>({
      initialFilters: { month: "", categoryId: "", search: "" },
      debounceMs: 180,
      fetchPurchases: (filters, signal) => {
        const deferred = createDeferred<string[]>();
        pending.push({ filters, signal, deferred });
        return deferred.promise;
      },
      onSuccess: (nextItems) => {
        items = nextItems;
      },
      onError: (msg) => {
        error = msg;
      },
      onLoadingChange: (nextLoading) => {
        loading = nextLoading;
      },
    });

    // Request 1: search "咖啡"
    coordinator.schedule({ month: "", categoryId: "", search: "咖啡" });
    await vi.advanceTimersByTimeAsync(180);
    expect(pending).toHaveLength(1);
    expect(pending[0].signal.aborted).toBe(false);
    expect(loading).toBe(true);

    // Filter changes to "茶" before Request 1 returns -> Request 1 aborted immediately
    coordinator.schedule({ month: "", categoryId: "", search: "茶" });
    expect(pending[0].signal.aborted).toBe(true);
    expect(loading).toBe(false);

    // Request 2 starts after debounce
    await vi.advanceTimersByTimeAsync(180);
    expect(pending).toHaveLength(2);
    expect(pending[1].signal.aborted).toBe(false);
    expect(loading).toBe(true);

    // Out-of-order arrival: Request 2 resolves first, Request 1 resolves later (ignoring abort)
    pending[1].deferred.resolve(["绿茶"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(items).toEqual(["绿茶"]);
    expect(loading).toBe(false);

    pending[0].deferred.resolve(["美式咖啡"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(items).toEqual(["绿茶"]);
    expect(error).toBeNull();
    expect(loading).toBe(false);
  });

  it("aborts in-flight request immediately when clearing back to initial filters and prevents stale overwrite", async () => {
    const pending: Array<{
      signal: AbortSignal;
      deferred: ReturnType<typeof createDeferred<string[]>>;
    }> = [];
    let items = ["全部记录 A", "全部记录 B"];
    let loading = false;

    const coordinator = createPurchaseFilterCoordinator<string>({
      initialFilters: { month: "", categoryId: "", search: "" },
      debounceMs: 180,
      fetchPurchases: (_filters, signal) => {
        const deferred = createDeferred<string[]>();
        pending.push({ signal, deferred });
        return deferred.promise;
      },
      onSuccess: (nextItems) => {
        items = nextItems;
      },
      onError: () => {},
      onLoadingChange: (nextLoading) => {
        loading = nextLoading;
      },
    });

    // Skip initial hydration render
    coordinator.schedule({ month: "", categoryId: "", search: "" });
    await vi.advanceTimersByTimeAsync(200);
    expect(pending).toHaveLength(0);

    // User types search term and waits 180ms so request fires
    coordinator.schedule({ month: "", categoryId: "", search: "咖啡" });
    await vi.advanceTimersByTimeAsync(180);
    expect(pending).toHaveLength(1);
    expect(pending[0].signal.aborted).toBe(false);
    expect(loading).toBe(true);

    // User clears search back to "" while Request 1 is still in flight
    coordinator.schedule({ month: "", categoryId: "", search: "" });
    expect(pending[0].signal.aborted).toBe(true);
    expect(loading).toBe(false);

    // Even if the slow response still resolves despite abort, it cannot overwrite the list
    pending[0].deferred.resolve(["仅咖啡"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(items).toEqual(["全部记录 A", "全部记录 B"]);

    // No redundant request fired for ""
    await vi.advanceTimersByTimeAsync(200);
    expect(pending).toHaveLength(1);
  });

  it("ignores errors from superseded requests when responses arrive out of order", async () => {
    const req1 = createDeferred<string[]>();
    const req2 = createDeferred<string[]>();
    const calls = [req1, req2];
    let idx = 0;

    let items = ["初始"];
    let error: string | null = null;
    let loading = false;

    const coordinator = createPurchaseFilterCoordinator<string>({
      initialFilters: { month: "", categoryId: "", search: "" },
      fetchPurchases: () => calls[idx++].promise,
      onSuccess: (nextItems) => {
        items = nextItems;
      },
      onError: (msg) => {
        error = msg;
      },
      onLoadingChange: (nextLoading) => {
        loading = nextLoading;
      },
    });

    const p1 = coordinator.fetchNow({ month: "2026-11", categoryId: "", search: "" });
    const p2 = coordinator.fetchNow({ month: "2026-12", categoryId: "", search: "" });

    req2.resolve(["12月记录"]);
    await p2;
    expect(items).toEqual(["12月记录"]);
    expect(error).toBeNull();
    expect(loading).toBe(false);

    req1.reject(new Error("旧请求 500 错误"));
    await p1;
    expect(items).toEqual(["12月记录"]);
    expect(error).toBeNull();
    expect(loading).toBe(false);
  });

  it("builds purchase query string cleanly", () => {
    expect(buildPurchasesApiQuery({ month: "", categoryId: "", search: "   " })).toBe(
      "/api/purchases",
    );
    expect(
      buildPurchasesApiQuery({ month: "2026-12", categoryId: "3", search: " 咖啡 " }),
    ).toBe("/api/purchases?month=2026-12&categoryId=3&search=%E5%92%96%E5%95%A1");
  });

  it("drops search from URL immediately when clearing search before slow request resolves", async () => {
    const pending: Array<{
      signal: AbortSignal;
      deferred: ReturnType<typeof createDeferred<string[]>>;
    }> = [];
    let items = ["全量 A", "全量 B"];
    let currentQs = "";
    const urlUpdates: Array<{ qs: string; mode: "push" | "replace" }> = [];
    let validationError: string | null = null;

    const coordinator = createPurchaseFilterCoordinator<string>({
      initialFilters: { month: "", categoryId: "", search: "" },
      debounceMs: 180,
      fetchPurchases: (_filters, signal) => {
        const deferred = createDeferred<string[]>();
        pending.push({ signal, deferred });
        return deferred.promise;
      },
      onSuccess: (nextItems) => {
        items = nextItems;
      },
      onError: () => {},
      onLoadingChange: () => {},
      onUrlSync: (qs, mode) => {
        currentQs = qs;
        urlUpdates.push({ qs, mode });
      },
      onValidationError: (msg) => {
        validationError = msg;
      },
    });

    // Continuous search input uses replaceState immediately
    coordinator.applyChange({ month: "", categoryId: "", search: "测试" }, "replace");
    expect(currentQs).toBe("search=%E6%B5%8B%E8%AF%95");
    expect(urlUpdates.at(-1)).toEqual({
      qs: "search=%E6%B5%8B%E8%AF%95",
      mode: "replace",
    });

    // Wait > 180ms so request fires and remains pending
    await vi.advanceTimersByTimeAsync(180);
    expect(pending).toHaveLength(1);
    expect(pending[0].signal.aborted).toBe(false);

    // Clear search box before slow request returns: URL must immediately drop search param
    coordinator.applyChange({ month: "", categoryId: "", search: "" }, "replace");
    expect(currentQs).toBe("");
    expect(urlUpdates.at(-1)).toEqual({ qs: "", mode: "replace" });
    expect(pending[0].signal.aborted).toBe(true);

    // Late resolution of stale slow request must neither change items nor re-introduce search in URL
    pending[0].deferred.resolve(["仅测试"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(items).toEqual(["全量 A", "全量 B"]);
    expect(currentQs).toBe("");
    expect(new URLSearchParams(currentQs).has("search")).toBe(false);

    // Discrete controls use pushState; inverted range yields validation error and cancels pending
    coordinator.applyChange({ month: "", categoryId: "2", search: "" }, "push");
    expect(urlUpdates.at(-1)).toEqual({ qs: "categoryId=2", mode: "push" });
    coordinator.applyChange(
      { month: "", categoryId: "2", search: "", minAmount: "500", maxAmount: "100" },
      "replace",
    );
    expect(validationError).toBe("最小金额不能大于最大金额");
    expect(validatePurchaseFilterInputs({ month: "", categoryId: "", search: "", startDate: "2026-12-20", endDate: "2026-12-01" })).toBe("开始日期不能晚于结束日期");
  });
});
