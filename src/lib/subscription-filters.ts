import type { SubscriptionStatus, SubscriptionStatusFilter } from "./finance";

export type ExtendedSubscriptionStatusFilter = SubscriptionStatusFilter | "expired";

export const EXTENDED_SUBSCRIPTION_STATUS_FILTERS: readonly ExtendedSubscriptionStatusFilter[] = [
  "all",
  "active",
  "expired",
  "dueSoon",
  "cancelled",
];

export interface SubscriptionFilterState {
  provider: string;
  categoryId: string;
  search: string;
  status: ExtendedSubscriptionStatusFilter;
}

export const EMPTY_SUBSCRIPTION_FILTERS: SubscriptionFilterState = {
  provider: "",
  categoryId: "",
  search: "",
  status: "all",
};

export function areSubscriptionFiltersEqual(
  a: SubscriptionFilterState,
  b: SubscriptionFilterState,
): boolean {
  return (
    a.provider === b.provider &&
    a.categoryId === b.categoryId &&
    a.search === b.search &&
    a.status === b.status
  );
}

export function matchesExtendedSubscriptionFilter(
  item: {
    name?: string;
    categoryId?: number;
    status: SubscriptionStatus;
    expired?: boolean;
    dueSoon?: boolean;
    provider?: string;
  },
  filters: {
    provider?: string;
    categoryId?: number;
    search?: string;
    status?: ExtendedSubscriptionStatusFilter;
  },
): boolean {
  if (filters.provider && item.provider !== filters.provider) {
    return false;
  }
  if (
    filters.categoryId !== undefined &&
    Number.isInteger(filters.categoryId) &&
    filters.categoryId > 0 &&
    item.categoryId !== filters.categoryId
  ) {
    return false;
  }
  const trimmedSearch = filters.search?.trim();
  if (trimmedSearch) {
    const itemName = (item.name ?? "").toLowerCase();
    if (!itemName.includes(trimmedSearch.toLowerCase())) {
      return false;
    }
  }
  switch (filters.status ?? "all") {
    case "active":
      return item.status === "active" && !item.expired;
    case "expired":
      return item.status === "active" && Boolean(item.expired);
    case "cancelled":
      return item.status === "cancelled";
    case "dueSoon":
      return Boolean(item.dueSoon);
    case "all":
      return true;
  }
}

export function buildSubscriptionsQueryString(filters: Partial<SubscriptionFilterState>): string {
  const params = new URLSearchParams();
  const provider = filters.provider?.trim();
  const categoryId = filters.categoryId?.trim();
  const search = filters.search?.trim();
  const status = filters.status;

  if (provider) params.set("provider", provider);
  if (categoryId) params.set("categoryId", categoryId);
  if (search) params.set("search", search);
  if (status && status !== "all") params.set("status", status);
  return params.toString();
}

export function buildExtendedSubscriptionsExportUrl(
  filters: Partial<SubscriptionFilterState>,
): string {
  const qs = buildSubscriptionsQueryString(filters);
  return `/api/export/subscriptions${qs ? `?${qs}` : ""}`;
}

export function buildSubscriptionsApiQuery(
  filters: Partial<SubscriptionFilterState>,
): string {
  const qs = buildSubscriptionsQueryString(filters);
  return `/api/subscriptions${qs ? `?${qs}` : ""}`;
}

export function parseSubscriptionsUrlFilters(
  searchParams: Pick<URLSearchParams, "get">,
): SubscriptionFilterState {
  const provider = searchParams.get("provider")?.trim() ?? "";
  const rawCategoryId = searchParams.get("categoryId")?.trim() ?? "";
  const categoryId = /^[1-9]\d*$/.test(rawCategoryId) ? rawCategoryId : "";
  const search = searchParams.get("search") ?? "";
  const rawStatus = searchParams.get("status")?.trim() ?? "all";
  const status = EXTENDED_SUBSCRIPTION_STATUS_FILTERS.includes(
    rawStatus as ExtendedSubscriptionStatusFilter,
  )
    ? (rawStatus as ExtendedSubscriptionStatusFilter)
    : "all";

  return {
    provider,
    categoryId,
    search,
    status,
  };
}
