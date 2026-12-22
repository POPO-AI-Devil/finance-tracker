import { Suspense } from "react";
import { SubscriptionsClient } from "@/components/SubscriptionsClient";
import {
  listCategoriesWithUsage,
  listProviders,
  listSubscriptions,
} from "@/lib/queries";
import { parseSubscriptionsUrlFilters } from "@/lib/subscription-filters";
import { searchParamsRecordToUrlSearchParams } from "@/lib/validation";

export const dynamic = "force-dynamic";

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const urlParams = searchParamsRecordToUrlSearchParams(resolved);
  const initialFilters = parseSubscriptionsUrlFilters(urlParams);

  const subData = listSubscriptions(undefined, {
    provider: initialFilters.provider || undefined,
    categoryId: initialFilters.categoryId ? Number(initialFilters.categoryId) : undefined,
    search: initialFilters.search.trim() || undefined,
    status: initialFilters.status,
  });
  const categories = listCategoriesWithUsage();
  const openNew = resolved.new === "1";

  return (
    <Suspense fallback={<div className="text-sm text-slate-500 p-4">加载订阅管理...</div>}>
      <SubscriptionsClient
        initialSubscriptions={subData.items}
        initialActiveMonthlyTotalCents={subData.activeMonthlyTotalCents}
        initialActiveCount={subData.activeCount}
        initialDueSoonCount={subData.dueSoonCount}
        initialExpiredCount={subData.expiredCount}
        initialCancelledCount={subData.cancelledCount}
        initialCounts={subData.counts}
        initialProviders={listProviders()}
        categories={categories}
        initialFilters={initialFilters}
        initialOpenNew={openNew}
      />
    </Suspense>
  );
}
