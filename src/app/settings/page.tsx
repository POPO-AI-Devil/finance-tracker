import { SettingsClient } from "@/components/SettingsClient";
import { getDisplayDbPath } from "@/db";
import {
  getBackupKeepCount,
  getJsonMaxBytes,
  getDisplayBackupsDir,
  isAutoBackupEnabled,
  listSnapshots,
  toPublicSnapshotInfo,
} from "@/lib/backup";
import { listCategoriesWithUsage } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const categories = listCategoriesWithUsage();
  const initialBackupState = {
    snapshots: listSnapshots().map(toPublicSnapshotInfo),
    backupsDir: getDisplayBackupsDir(),
    autoBackupEnabled: isAutoBackupEnabled(),
    keepCount: getBackupKeepCount(),
    jsonMaxBytes: getJsonMaxBytes(),
  };

  return (
    <SettingsClient
      initialCategories={categories}
      dbPath={getDisplayDbPath()}
      initialBackupState={initialBackupState}
    />
  );
}
