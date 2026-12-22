"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileJson,
  HardDriveDownload,
  RefreshCw,
  Upload,
} from "lucide-react";
import type { JsonRestorePreview, PublicSnapshotInfo } from "@/lib/backup";
import { validateJsonFileMeta, validateJsonHeaderBytes } from "@/lib/file-validation";
import type { NotifyChannel } from "@/lib/notify/types";
import { ConfirmModal } from "./ConfirmModal";


export interface InitialBackupState {
  snapshots: PublicSnapshotInfo[];
  backupsDir: string;
  autoBackupEnabled: boolean;
  keepCount: number;
  jsonMaxBytes: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function channelDisplayName(channel: NotifyChannel): string {
  switch (channel) {
    case "ntfy":
      return "ntfy";
    case "telegram":
      return "Telegram Bot";
    case "email":
      return "邮件（SMTP）";
  }
}

export function BackupRestoreSection({
  initialState,
  onDataRestored,
}: {
  initialState: InitialBackupState;
  onDataRestored: (meta?: { notifyCredentialChannels?: NotifyChannel[] }) => Promise<void> | void;
}) {
  const [snapshots, setSnapshots] = useState<PublicSnapshotInfo[]>(initialState.snapshots);
  const [backupsDir, setBackupsDir] = useState<string>(initialState.backupsDir);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(
    initialState.autoBackupEnabled,
  );
  const [keepCount, setKeepCount] = useState<number>(initialState.keepCount);

  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [previewing, setPreviewing] = useState(false);
  const [selectedFilename, setSelectedFilename] = useState<string>("");
  const [pendingBackup, setPendingBackup] = useState<unknown>(null);
  const [restorePreview, setRestorePreview] = useState<JsonRestorePreview | null>(null);
  const [snapshotTarget, setSnapshotTarget] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);

  async function refreshBackups() {
    setRefreshing(true);
    try {
      const res = await fetch("/api/backups", { cache: "no-store" });
      if (!res.ok) {
        throw new Error("加载快照列表失败");
      }
      const data = (await res.json()) as InitialBackupState;
      setSnapshots(data.snapshots);
      setBackupsDir(data.backupsDir);
      setAutoBackupEnabled(data.autoBackupEnabled);
      setKeepCount(data.keepCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载快照列表失败");
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCreateSnapshot() {
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const payload = (await res.json()) as {
        error?: string;
        snapshot?: PublicSnapshotInfo;
      };
      if (!res.ok || !payload.snapshot) {
        throw new Error(payload.error ?? "立即备份失败");
      }
      const countsText = payload.snapshot.counts
        ? `（${payload.snapshot.counts.categories} 分类 · ${payload.snapshot.counts.purchases} 购物 · ${payload.snapshot.counts.subscriptions} 订阅）`
        : "";
      setNotice(`已生成并校验快照 ${payload.snapshot.filename}${countsText}`);
      await refreshBackups();
    } catch (err) {
      setError(err instanceof Error ? err.message : "立即备份失败");
    } finally {
      setCreating(false);
    }
  }

  function clearPendingRestore() {
    setSnapshotTarget(null);
    setSelectedFilename("");
    setPendingBackup(null);
    setRestorePreview(null);
    setConfirmOpen(false);
  }

  async function handleSelectJsonFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setError(null);
    setNotice(null);
    clearPendingRestore();

    const metaError = validateJsonFileMeta(file, initialState.jsonMaxBytes);
    if (metaError) {
      setError(metaError);
      return;
    }

    setPreviewing(true);
    try {
      const headBytes = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
      const headerError = validateJsonHeaderBytes(headBytes);
      if (headerError) {
        throw new Error(headerError);
      }

      const fullBuffer = await file.arrayBuffer();
      if (new Uint8Array(fullBuffer).includes(0x00)) {
        throw new Error("文件校验失败：检测到 NUL 空字节，请选择有效的 JSON 备份文件");
      }

      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(fullBuffer);
      } catch {
        throw new Error("所选文件不是有效的 UTF-8 JSON 格式");
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(text);
      } catch {
        throw new Error("所选文件不是有效的 JSON 格式");
      }

      const res = await fetch("/api/backups/restore/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup: parsedJson }),
      });
      const payload = (await res.json()) as JsonRestorePreview & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "JSON 备份校验失败");
      }

      setSelectedFilename(file.name);
      setPendingBackup(parsedJson);
      setRestorePreview(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "解析或校验 JSON 备份失败");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleExport() {
    setError(null);
    try {
      const response = await fetch("/api/export/json", { cache: "no-store" });
      if (!response.ok) throw new Error("JSON 导出失败，请使用 SQLite 快照");
      if (response.headers.get("X-Backup-Exceeds-Limit") === "true") {
        setError("导出的 JSON 超出当前恢复上限，请使用「立即备份」保存可恢复的 SQLite 快照。");
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "finance-backup.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      setError("JSON 导出失败，请使用 SQLite 快照");
    }
  }

  async function handleConfirmRestore() {
    if (!snapshotTarget && (!pendingBackup || !restorePreview)) return;
    setRestoring(true);
    setError(null);
    setNotice(null);
    try {
      const endpoint = snapshotTarget ? `/api/backups/${encodeURIComponent(snapshotTarget)}/restore` : "/api/backups/restore";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          backup: snapshotTarget ? undefined : pendingBackup,
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        preRestoreSnapshot?: PublicSnapshotInfo;
        imported?: { categories: number; purchases: number; subscriptions: number };
        importedSettingsCount?: number;
        notifyCredentialChannels?: NotifyChannel[];
      };
      if (!res.ok || !payload.imported) {
        throw new Error(payload.error ?? "恢复数据失败");
      }

      const snapName = payload.preRestoreSnapshot?.filename
        ? `，已预先保存快照 ${payload.preRestoreSnapshot.filename}`
        : "";
      const credentialChannels = payload.notifyCredentialChannels ?? [];
      const notifyNote =
        credentialChannels.length > 0
          ? `；已恢复推送非敏感配置，请前往上方「提醒推送」重新填写凭据（${credentialChannels.map(channelDisplayName).join("、")}）`
          : (payload.importedSettingsCount ?? 0) > 0
            ? `；已恢复 ${payload.importedSettingsCount} 项推送设置`
            : "";
      setNotice(
        `已恢复 ${payload.imported.categories} 个分类、${payload.imported.purchases} 笔购物记录、${payload.imported.subscriptions} 项订阅${snapName}${notifyNote}`,
      );
      clearPendingRestore();
      await Promise.all([
        refreshBackups(),
        Promise.resolve(onDataRestored({ notifyCredentialChannels: credentialChannels })),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "恢复数据失败");
      setConfirmOpen(false);
    } finally {
      setRestoring(false);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">备份与恢复</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            完整备份请优先使用 SQLite 快照，可在下方恢复。JSON 恢复上限为 {formatBytes(initialState.jsonMaxBytes)}。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCreateSnapshot}
            disabled={creating}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
          >
            <HardDriveDownload className="w-4 h-4" />
            <span>{creating ? "备份中..." : "立即备份"}</span>
          </button>

          <button type="button" onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100"
          >
            <FileJson className="w-4 h-4 text-indigo-600" />
            <span>导出 JSON 全量数据</span>
          </button>

          <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 cursor-pointer">
            <Upload className="w-4 h-4 text-amber-600" />
            <span>{previewing ? "校验中..." : "从 JSON 恢复"}</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleSelectJsonFile}
              disabled={previewing || restoring}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-4 py-2.5">
        <div>
          快照目录：
          <code className="ml-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-800">
            {backupsDir}
          </code>
        </div>
        <div>
          自动快照：
          <span
            className={`ml-1 font-medium ${
              autoBackupEnabled ? "text-emerald-700" : "text-slate-500"
            }`}
          >
            {autoBackupEnabled ? `已启用（每 24 小时，保留最近 ${keepCount} 份）` : "已关闭（BACKUP_ENABLED=false）"}
          </span>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      {/* JSON Restore Preview Card */}
      {restorePreview && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                JSON 恢复预览：{selectedFilename}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5" suppressHydrationWarning>
                Schema v{restorePreview.schemaVersion} · 导出时间：
                {formatTimestamp(restorePreview.exportedAt)}
              </p>
            </div>
            <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-amber-100 text-amber-800">
              待确认替换
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-white border border-amber-200/80 p-3 space-y-1">
              <div className="font-medium text-slate-700">将导入的数据</div>
              <div className="text-slate-600">
                {restorePreview.willImport.categories} 个分类 ·{" "}
                {restorePreview.willImport.purchases} 笔购物记录 ·{" "}
                {restorePreview.willImport.subscriptions} 项订阅 · {restorePreview.willImport.charges} 笔扣款
                {restorePreview.willImport.settings > 0 ? ` · ${restorePreview.willImport.settings} 项设置` : ""}
                {restorePreview.willImport.budgets > 0 ? ` · ${restorePreview.willImport.budgets} 条预算` : ""}
              </div>
            </div>
            <div className="rounded-lg bg-white border border-slate-200 p-3 space-y-1">
              <div className="font-medium text-slate-700">将被替换的当前数据</div>
              <div className="text-slate-600">
                {restorePreview.currentCounts.categories} 个分类 ·{" "}
                {restorePreview.currentCounts.purchases} 笔购物记录 ·{" "}
                {restorePreview.currentCounts.subscriptions} 项订阅 · {restorePreview.currentCounts.charges} 笔扣款
                {restorePreview.currentCounts.settings > 0 ? ` · ${restorePreview.currentCounts.settings} 项设置` : ""}
                {restorePreview.currentCounts.budgets > 0 ? ` · ${restorePreview.currentCounts.budgets} 条预算` : ""}
              </div>
            </div>
          </div>

          <p className="text-xs text-amber-900">
            确认恢复后，系统会先自动生成一份当前数据库的 SQLite 快照，再在单个事务内替换全部数据。
          </p>

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={clearPendingRestore}
              disabled={restoring}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={restoring}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
            >
              确认恢复数据
            </button>
          </div>
        </div>
      )}

      {/* Snapshot List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            已有快照（{snapshots.length}）
          </h3>
          <button
            type="button"
            onClick={refreshBackups}
            disabled={refreshing}
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>刷新</span>
          </button>
        </div>

        {snapshots.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-500">
            暂无快照。点击右上角「立即备份」即可创建并校验第一份 SQLite 快照。
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-medium">快照文件</th>
                  <th className="py-2.5 px-3 font-medium">时间</th>
                  <th className="py-2.5 px-3 font-medium">大小</th>
                  <th className="py-2.5 px-3 font-medium">校验状态</th>
                  <th className="py-2.5 px-3 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshots.map((snap) => (
                  <tr key={snap.filename} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono text-slate-800">{snap.filename}</td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap" suppressHydrationWarning>
                      {formatTimestamp(snap.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {formatBytes(snap.sizeBytes)}
                    </td>
                    <td className="py-2.5 px-3">
                      {snap.verified ? (
                        <div className="inline-flex items-center gap-1.5 text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-medium">通过</span>
                          {snap.counts && (
                            <span className="text-slate-500">
                              ({snap.counts.categories} 分类 · {snap.counts.purchases} 购物 ·{" "}
                              {snap.counts.subscriptions} 订阅)
                            </span>
                          )}
                        </div>
                      ) : (
                        <div
                          className="inline-flex items-center gap-1.5 text-rose-700"
                          title={snap.error ?? "完整性校验失败"}
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-medium">异常</span>
                          {snap.error && (
                            <span className="text-rose-600 truncate max-w-52">{snap.error}</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button type="button" disabled={!snap.verified || restoring || previewing}
                        className="text-xs font-medium text-rose-700 px-2 py-1 disabled:opacity-40"
                        onClick={() => { clearPendingRestore(); setSnapshotTarget(snap.filename); setConfirmOpen(true); }}>
                        恢复
                      </button>
                      <a
                        href={`/api/backups/${encodeURIComponent(snap.filename)}`}
                        download
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-indigo-600 hover:bg-indigo-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>下载</span>
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmOpen}
        title={snapshotTarget ? "确认从 SQLite 快照恢复" : "确认从 JSON 恢复数据"}
        description={
          snapshotTarget
            ? `确定要用快照「${snapshotTarget}」替换当前整个数据库吗？系统将先保存当前数据库快照，恢复校验失败时自动回滚。`
            : restorePreview
            ? `确定要用「${selectedFilename}」中的 ${restorePreview.willImport.categories} 个分类、${restorePreview.willImport.purchases} 笔购物记录和 ${restorePreview.willImport.subscriptions} 项订阅替换当前全部数据吗？系统将在替换前自动生成一份 SQLite 快照。`
            : ""
        }
        confirmLabel="确认替换并恢复"
        loading={restoring}
        onCancel={() => { setSnapshotTarget(null); setConfirmOpen(false); }}
        onConfirm={handleConfirmRestore}
      />
    </section>
  );
}
