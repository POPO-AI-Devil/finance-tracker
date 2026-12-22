export interface PurchaseFilterState {
  month: string;
  categoryId: string;
  search: string;
}

export function arePurchaseFiltersEqual(
  a: PurchaseFilterState,
  b: PurchaseFilterState,
): boolean {
  return (
    a.month === b.month &&
    a.categoryId === b.categoryId &&
    a.search === b.search
  );
}

export function buildPurchasesApiQuery(filters: PurchaseFilterState): string {
  const params = new URLSearchParams();
  if (filters.month) params.set("month", filters.month);
  if (filters.categoryId) params.set("categoryId", filters.categoryId);
  if (filters.search.trim()) params.set("search", filters.search.trim());
  const qs = params.toString();
  return `/api/purchases${qs ? `?${qs}` : ""}`;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === "AbortError"
  );
}

export interface PurchaseFilterCoordinatorOptions<T> {
  initialFilters: PurchaseFilterState;
  debounceMs?: number;
  fetchPurchases: (
    filters: PurchaseFilterState,
    signal: AbortSignal,
  ) => Promise<T[]>;
  onSuccess: (items: T[], filters: PurchaseFilterState) => void;
  onError: (message: string | null) => void;
  onLoadingChange: (loading: boolean) => void;
}

export interface PurchaseFilterCoordinator {
  schedule: (filters: PurchaseFilterState) => void;
  fetchNow: (filters: PurchaseFilterState) => Promise<void>;
  cancelPending: () => void;
  dispose: () => void;
  getLatestSeq: () => number;
}

/**
 * Coordinates debounced purchase filter requests so any filter change immediately
 * aborts the previous request and stale out-of-order responses never overwrite newer state.
 */
export function createPurchaseFilterCoordinator<T>(
  options: PurchaseFilterCoordinatorOptions<T>,
): PurchaseFilterCoordinator {
  const debounceMs = options.debounceMs ?? 180;
  let latestSeq = 0;
  let activeController: AbortController | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let committedFilters: PurchaseFilterState = { ...options.initialFilters };
  let hasError = false;

  function clearDebounceTimer() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function clearErrorIfNeeded() {
    if (hasError) {
      hasError = false;
      options.onError(null);
    }
  }

  function cancelPendingInternal(notifyLoading: boolean) {
    clearDebounceTimer();
    if (activeController) {
      latestSeq += 1;
      const controller = activeController;
      activeController = null;
      controller.abort();
      if (notifyLoading) {
        options.onLoadingChange(false);
      }
    }
  }

  async function fetchNow(nextFilters: PurchaseFilterState): Promise<void> {
    clearDebounceTimer();
    const seq = ++latestSeq;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;

    options.onLoadingChange(true);
    clearErrorIfNeeded();

    try {
      const items = await options.fetchPurchases(nextFilters, controller.signal);
      if (seq !== latestSeq || controller.signal.aborted) {
        return;
      }
      committedFilters = { ...nextFilters };
      options.onSuccess(items, nextFilters);
    } catch (err) {
      if (seq !== latestSeq || controller.signal.aborted || isAbortError(err)) {
        return;
      }
      hasError = true;
      options.onError(err instanceof Error ? err.message : "获取购物记录失败");
    } finally {
      if (seq === latestSeq) {
        activeController = null;
        options.onLoadingChange(false);
      }
    }
  }

  function schedule(nextFilters: PurchaseFilterState): void {
    // Cancel any debounced timer or in-flight request immediately when filters change,
    // even if the new filters match the last committed filters.
    cancelPendingInternal(true);
    clearErrorIfNeeded();

    if (arePurchaseFiltersEqual(committedFilters, nextFilters)) {
      return;
    }

    const snapshot: PurchaseFilterState = { ...nextFilters };
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void fetchNow(snapshot);
    }, debounceMs);
  }

  return {
    schedule,
    fetchNow,
    cancelPending: () => cancelPendingInternal(true),
    dispose: () => cancelPendingInternal(false),
    getLatestSeq: () => latestSeq,
  };
}
