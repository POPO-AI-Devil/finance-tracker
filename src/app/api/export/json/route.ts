import { exportJsonBackup } from "@/lib/backup";
import { getTodayDateString } from "@/lib/finance";

export const dynamic = "force-dynamic";

export async function GET() {
  const payload = exportJsonBackup();
  const dateSuffix = getTodayDateString().replace(/[^0-9-]/g, "") || "data";
  const filename = `finance-backup-${dateSuffix}.json`;

  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
