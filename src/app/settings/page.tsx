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
import { getPublicNotifySettings, listNotificationLogs } from "@/lib/notify";
import { listBudgets, listCategoriesWithUsage } from "@/lib/queries";
import { getCsvImportMaxBytes } from "@/lib/request-guard";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const categories = listCategoriesWithUsage();
  const budgets = listBudgets();
  const initialBackupState = {
    snapshots: listSnapshots().map(toPublicSnapshotInfo),
    backupsDir: getDisplayBackupsDir(),
    autoBackupEnabled: isAutoBackupEnabled(),
    keepCount: getBackupKeepCount(),
    jsonMaxBytes: getJsonMaxBytes(),
  };
  const initialNotifyState = {
    settings: getPublicNotifySettings(),
    logs: listNotificationLogs(20),
  };

  return (
    <SettingsClient
      initialCategories={categories}
      initialBudgets={budgets}
      dbPath={getDisplayDbPath()}
      initialBackupState={initialBackupState}
      initialNotifyState={initialNotifyState}
      csvImportMaxBytes={getCsvImportMaxBytes()}
    />
  );
}
