import { SubscriptionsClient } from "@/components/SubscriptionsClient";
import { listProviders, listCategoriesWithUsage, listSubscriptions } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const resolved = await searchParams;
  const subData = listSubscriptions();
  const categories = listCategoriesWithUsage();
  const openNew = resolved.new === "1";

  return (
    <SubscriptionsClient
      key={openNew ? "new" : "list"}
      initialSubscriptions={subData.items}
      initialActiveMonthlyTotalCents={subData.activeMonthlyTotalCents}
      initialActiveCount={subData.activeCount}
      initialDueSoonCount={subData.dueSoonCount}
      initialProviders={listProviders()}
      categories={categories}
      initialOpenNew={openNew}
    />
  );
}
