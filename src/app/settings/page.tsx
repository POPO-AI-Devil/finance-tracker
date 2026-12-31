import { SettingsClient, type SettingsTab } from "@/components/SettingsClient";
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

function parseInitialSettingsTab(raw?: string): SettingsTab {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (normalized === "import" || normalized === "import-export" || normalized === "export") {
    return "import";
  }
  if (normalized === "notify" || normalized === "notifications") {
    return "notify";
  }
  if (normalized === "backup" || normalized === "backups" || normalized === "storage") {
    return "backup";
  }
  if (normalized === "appearance" || normalized === "theme" || normalized === "themes") {
    return "appearance";
  }
  return "categories";
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const rawTab = (await searchParams).tab;
  const initialTab = parseInitialSettingsTab(typeof rawTab === "string" ? rawTab : undefined);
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
      initialTab={initialTab}
      initialCategories={categories}
      initialBudgets={budgets}
      dbPath={getDisplayDbPath()}
      initialBackupState={initialBackupState}
      initialNotifyState={initialNotifyState}
      csvImportMaxBytes={getCsvImportMaxBytes()}
    />
  );
}
