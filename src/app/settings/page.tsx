import { SettingsClient } from "@/components/SettingsClient";
import { listCategoriesWithUsage } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const categories = listCategoriesWithUsage();
  return (
    <SettingsClient
      initialCategories={categories}
      dbPath="./data/finance.db"
    />
  );
}
