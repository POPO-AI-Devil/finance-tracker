import { exportJsonBackup, getJsonMaxBytes } from "@/lib/backup";
import { getTodayDateString } from "@/lib/finance";

export const dynamic = "force-dynamic";

export async function GET() {
  const payload = exportJsonBackup();
  const dateSuffix = getTodayDateString().replace(/[^0-9-]/g, "") || "data";
  const filename = `finance-backup-${dateSuffix}.json`;

  const json = JSON.stringify(payload);
  const restoreBytes = Buffer.byteLength(json) + Buffer.byteLength('{"confirm":true,"backup":}');
  return new Response(json, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Backup-Exceeds-Limit": String(restoreBytes > getJsonMaxBytes()),
      "Cache-Control": "no-store",
    },
  });
}
