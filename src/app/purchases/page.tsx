import { PurchasesClient } from "@/components/PurchasesClient";
import { listCategoriesWithUsage, listPurchases } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const resolved = await searchParams;
  const purchases = listPurchases();
  const categories = listCategoriesWithUsage();

  return (
    <PurchasesClient
      initialPurchases={purchases}
      categories={categories}
      initialOpenNew={resolved.new === "1"}
    />
  );
}
