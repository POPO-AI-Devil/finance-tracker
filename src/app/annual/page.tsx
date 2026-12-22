import { AnnualClient } from "@/components/AnnualClient";
import { getAnnualData } from "@/lib/queries";
import { parseYearQueryParam } from "@/lib/validation";

export const dynamic = "force-dynamic";

export default async function AnnualPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const rawYear = (await searchParams).year;
  const parsed = parseYearQueryParam(
    new URLSearchParams(typeof rawYear === "string" ? `year=${encodeURIComponent(rawYear)}` : ""),
  );
  const initialData = getAnnualData(parsed.ok ? parsed.data.year : undefined);

  return <AnnualClient initialData={initialData} />;
}
