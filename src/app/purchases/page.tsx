import { Suspense } from "react";
import { PurchasesClient } from "@/components/PurchasesClient";
import { parseYuanToCents } from "@/lib/finance";
import { parsePurchasesUrlFilters } from "@/lib/purchase-filter-request";
import {
  getLatestPurchase,
  listCategoriesWithUsage,
  listPaymentMethods,
  listProviders,
  listPurchaseMonths,
  listPurchasesPage,
} from "@/lib/queries";
import {
  searchParamsRecordToUrlSearchParams,
  type PurchaseFilterParams,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const urlParams = searchParamsRecordToUrlSearchParams(resolved);
  const initialFilters = parsePurchasesUrlFilters(urlParams);

  const minCents = initialFilters.minAmount ? parseYuanToCents(initialFilters.minAmount) : null;
  const maxCents = initialFilters.maxAmount ? parseYuanToCents(initialFilters.maxAmount) : null;
  const validAmountRange =
    minCents === null || maxCents === null || minCents <= maxCents;
  const validDateRange =
    !initialFilters.startDate ||
    !initialFilters.endDate ||
    initialFilters.startDate <= initialFilters.endDate;

  const serverFilters: PurchaseFilterParams = {
    month: initialFilters.month || undefined,
    categoryId: initialFilters.categoryId ? Number(initialFilters.categoryId) : undefined,
    provider: initialFilters.provider || undefined,
    paymentMethod: initialFilters.paymentMethod || undefined,
    search: initialFilters.search.trim() || undefined,
    note: initialFilters.note.trim() || undefined,
    minAmountCents: validAmountRange && minCents !== null ? minCents : undefined,
    maxAmountCents: validAmountRange && maxCents !== null ? maxCents : undefined,
    startDate: validDateRange && initialFilters.startDate ? initialFilters.startDate : undefined,
    endDate: validDateRange && initialFilters.endDate ? initialFilters.endDate : undefined,
  };

  const pageData = listPurchasesPage(serverFilters, {
    page: initialFilters.page,
    pageSize: initialFilters.pageSize,
  });
  const normalizedInitialFilters = {
    ...initialFilters,
    page: pageData.page,
    pageSize: pageData.pageSize,
  };
  const categories = listCategoriesWithUsage();
  const openNew = resolved.new === "1";

  return (
    <Suspense fallback={<div className="text-sm text-slate-500 p-4">加载购物记录...</div>}>
      <PurchasesClient
        initialPageData={pageData}
        initialProviders={listProviders()}
        initialPaymentMethods={listPaymentMethods()}
        initialMonths={listPurchaseMonths()}
        initialLatestPurchase={getLatestPurchase()}
        categories={categories}
        initialFilters={normalizedInitialFilters}
        initialOpenNew={openNew}
      />
    </Suspense>
  );
}
