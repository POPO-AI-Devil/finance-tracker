import { DashboardClient } from "@/components/DashboardClient";
import { getDashboardData } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const initialData = getDashboardData();
  return <DashboardClient initialData={initialData} />;
}
