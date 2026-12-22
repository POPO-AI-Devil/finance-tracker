import { SubscriptionsClient } from "@/components/SubscriptionsClient";
import { listCategoriesWithUsage, listSubscriptions } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const resolved = await searchParams;
  const subData = listSubscriptions();
  const categories = listCategoriesWithUsage();

  return (
    <SubscriptionsClient
      initialSubscriptions={subData.items}
      initialActiveMonthlyTotalCents={subData.activeMonthlyTotalCents}
      initialActiveCount={subData.activeCount}
      initialDueSoonCount={subData.dueSoonCount}
      categories={categories}
      initialOpenNew={resolved.new === "1"}
    />
  );
}
