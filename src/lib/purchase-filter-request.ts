import { isValidDateString, isValidYearMonth, parseYuanToCents } from "./finance";

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

export function validatePurchaseFilterInputs(f: PurchaseFilterState): string | null {
  const minRaw = f.minAmount?.trim() ?? "";
  const maxRaw = f.maxAmount?.trim() ?? "";
  const minCents = minRaw ? parseYuanToCents(minRaw) : null;
  const maxCents = maxRaw ? parseYuanToCents(maxRaw) : null;
  if (minRaw && minCents === null) {
    return "最小金额格式无效（最多两位小数）";
  }
  if (maxRaw && maxCents === null) {
    return "最大金额格式无效（最多两位小数）";
  }
  if (minCents !== null && maxCents !== null && minCents > maxCents) {
    return "最小金额不能大于最大金额";
  }
  if (f.startDate && f.endDate && f.startDate > f.endDate) {
    return "开始日期不能晚于结束日期";
  }
  return null;
}

export interface PurchaseFilterState {
  month: string;
  categoryId: string;
  search: string;
  provider?: string;
  paymentMethod?: string;
  note?: string;
  minAmount?: string;
  maxAmount?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}

export interface NormalizedPurchaseFilterState {
  month: string;
  categoryId: string;
  search: string;
  provider: string;
  paymentMethod: string;
  note: string;
  minAmount: string;
  maxAmount: string;
  startDate: string;
  endDate: string;
  page: number;
  pageSize: number;
}

export const EMPTY_PURCHASE_FILTERS: NormalizedPurchaseFilterState = {
  month: "",
  categoryId: "",
  search: "",
  provider: "",
  paymentMethod: "",
  note: "",
  minAmount: "",
  maxAmount: "",
  startDate: "",
  endDate: "",
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

export function normalizePurchaseFilters(
  filters: PurchaseFilterState,
): NormalizedPurchaseFilterState {
  const page =
    typeof filters.page === "number" && Number.isInteger(filters.page) && filters.page >= 1
      ? filters.page
      : 1;
  const pageSize =
    typeof filters.pageSize === "number" &&
    Number.isInteger(filters.pageSize) &&
    filters.pageSize >= 1 &&
    filters.pageSize <= MAX_PAGE_SIZE
      ? filters.pageSize
      : DEFAULT_PAGE_SIZE;

  return {
    month: filters.month ?? "",
    categoryId: filters.categoryId ?? "",
    search: filters.search ?? "",
    provider: filters.provider ?? "",
    paymentMethod: filters.paymentMethod ?? "",
    note: filters.note ?? "",
    minAmount: filters.minAmount ?? "",
    maxAmount: filters.maxAmount ?? "",
    startDate: filters.startDate ?? "",
    endDate: filters.endDate ?? "",
    page,
    pageSize,
  };
}

export function arePurchaseFiltersEqual(
  a: PurchaseFilterState,
  b: PurchaseFilterState,
): boolean {
  const na = normalizePurchaseFilters(a);
  const nb = normalizePurchaseFilters(b);
  return (
    na.month === nb.month &&
    na.categoryId === nb.categoryId &&
    na.search === nb.search &&
    na.provider === nb.provider &&
    na.paymentMethod === nb.paymentMethod &&
    na.note === nb.note &&
    na.minAmount === nb.minAmount &&
    na.maxAmount === nb.maxAmount &&
    na.startDate === nb.startDate &&
    na.endDate === nb.endDate &&
    na.page === nb.page &&
    na.pageSize === nb.pageSize
  );
}

export function buildPurchasesQueryString(
  filters: PurchaseFilterState,
  options: { includePagination?: boolean } = {},
): string {
  const { includePagination = true } = options;
  const n = normalizePurchaseFilters(filters);
  const params = new URLSearchParams();
  if (n.month) params.set("month", n.month);
  if (n.categoryId) params.set("categoryId", n.categoryId);
  if (n.provider.trim()) params.set("provider", n.provider.trim());
  if (n.paymentMethod.trim()) params.set("paymentMethod", n.paymentMethod.trim());
  if (n.search.trim()) params.set("search", n.search.trim());
  if (n.note.trim()) params.set("note", n.note.trim());
  if (n.minAmount.trim()) params.set("minAmount", n.minAmount.trim());
  if (n.maxAmount.trim()) params.set("maxAmount", n.maxAmount.trim());
  if (n.startDate) params.set("startDate", n.startDate);
  if (n.endDate) params.set("endDate", n.endDate);
  if (includePagination) {
    if (n.page > 1) params.set("page", String(n.page));
    if (n.pageSize !== DEFAULT_PAGE_SIZE) params.set("pageSize", String(n.pageSize));
  }
  return params.toString();
}

export function buildPurchasesApiQuery(filters: PurchaseFilterState): string {
  const qs = buildPurchasesQueryString(filters, { includePagination: true });
  return `/api/purchases${qs ? `?${qs}` : ""}`;
}

export function buildPurchasesExportUrl(filters: PurchaseFilterState): string {
  const qs = buildPurchasesQueryString(filters, { includePagination: false });
  return `/api/export/purchases${qs ? `?${qs}` : ""}`;
}

export function parsePurchasesUrlFilters(
  searchParams: Pick<URLSearchParams, "get">,
): NormalizedPurchaseFilterState {
  const rawMonth = searchParams.get("month")?.trim() ?? "";
  const month = rawMonth && isValidYearMonth(rawMonth) ? rawMonth : "";

  const rawCategoryId = searchParams.get("categoryId")?.trim() ?? "";
  const categoryId = /^[1-9]\d*$/.test(rawCategoryId) ? rawCategoryId : "";

  const provider = searchParams.get("provider")?.trim() ?? "";
  const paymentMethod = searchParams.get("paymentMethod")?.trim() ?? "";
  const search = searchParams.get("search") ?? "";
  const note = searchParams.get("note") ?? "";

  const rawMin = searchParams.get("minAmount")?.trim() ?? "";
  const minCents = rawMin ? parseYuanToCents(rawMin) : null;
  const minAmount = minCents !== null && minCents >= 0 ? rawMin : "";

  const rawMax = searchParams.get("maxAmount")?.trim() ?? "";
  const maxCents = rawMax ? parseYuanToCents(rawMax) : null;
  const maxAmount = maxCents !== null && maxCents >= 0 ? rawMax : "";

  const rawStart = searchParams.get("startDate")?.trim() ?? "";
  const startDate = rawStart && isValidDateString(rawStart) ? rawStart : "";

  const rawEnd = searchParams.get("endDate")?.trim() ?? "";
  const endDate = rawEnd && isValidDateString(rawEnd) ? rawEnd : "";

  const rawPage = searchParams.get("page")?.trim() ?? "";
  const parsedPage = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : 1;
  const page = Number.isSafeInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const rawPageSize = searchParams.get("pageSize")?.trim() ?? "";
  const parsedPageSize = /^[1-9]\d*$/.test(rawPageSize) ? Number(rawPageSize) : DEFAULT_PAGE_SIZE;
  const pageSize =
    Number.isSafeInteger(parsedPageSize) &&
    parsedPageSize >= 1 &&
    parsedPageSize <= MAX_PAGE_SIZE
      ? parsedPageSize
      : DEFAULT_PAGE_SIZE;

  return {
    month,
    categoryId,
    search,
    provider,
    paymentMethod,
    note,
    minAmount,
    maxAmount,
    startDate,
    endDate,
    page,
    pageSize,
  };
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === "AbortError"
  );
}

export interface PurchaseFilterCoordinatorOptions<T, TResult = T[]> {
  initialFilters: PurchaseFilterState;
  debounceMs?: number;
  fetchPurchases: (
    filters: PurchaseFilterState,
    signal: AbortSignal,
  ) => Promise<TResult>;
  onSuccess: (result: TResult, filters: PurchaseFilterState) => void;
  onError: (message: string | null) => void;
  onLoadingChange: (loading: boolean) => void;
  onUrlSync?: (queryString: string, mode: "push" | "replace") => void;
  onValidationError?: (message: string | null) => void;
}

export interface PurchaseFilterCoordinator {
  applyChange: (filters: PurchaseFilterState, mode: "push" | "replace") => void;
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
export function createPurchaseFilterCoordinator<T, TResult = T[]>(
  options: PurchaseFilterCoordinatorOptions<T, TResult>,
): PurchaseFilterCoordinator {
  const debounceMs = options.debounceMs ?? 180;
  let latestSeq = 0;
  let activeController: AbortController | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let committedFilters: NormalizedPurchaseFilterState = normalizePurchaseFilters(
    options.initialFilters,
  );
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
      const result = await options.fetchPurchases(nextFilters, controller.signal);
      if (seq !== latestSeq || controller.signal.aborted) {
        return;
      }
      committedFilters = normalizePurchaseFilters(nextFilters);
      options.onSuccess(result, nextFilters);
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

  function applyChange(nextFilters: PurchaseFilterState, mode: "push" | "replace"): void {
    const qs = buildPurchasesQueryString(nextFilters, { includePagination: true });
    options.onUrlSync?.(qs, mode);

    const validationMsg = validatePurchaseFilterInputs(nextFilters);
    options.onValidationError?.(validationMsg);
    if (validationMsg) {
      cancelPendingInternal(true);
      return;
    }

    if (mode === "push") {
      void fetchNow(nextFilters);
    } else {
      schedule(nextFilters);
    }
  }

  return {
    applyChange,
    schedule,
    fetchNow,
    cancelPending: () => cancelPendingInternal(true),
    dispose: () => cancelPendingInternal(false),
    getLatestSeq: () => latestSeq,
  };
}
