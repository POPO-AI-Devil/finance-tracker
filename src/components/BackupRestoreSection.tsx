"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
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
  dbPath,
  initialState,
  onDataRestored,
}: {
  dbPath?: string;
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
      link.download =
        response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ??
        "finance-backup.json";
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
      const endpoint = snapshotTarget
        ? `/api/backups/${encodeURIComponent(snapshotTarget)}/restore`
        : "/api/backups/restore";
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
          ? `；已恢复推送非敏感配置，请前往「提醒推送」重新填写凭据（${credentialChannels.map(channelDisplayName).join("、")}）`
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
    <div className="space-y-6">
      {/* Local SQLite Path, Status & Action Bar */}
      <section className="rounded-[var(--lp-radius-lg)] bg-[var(--lp-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[var(--lp-accent)]" aria-hidden="true" />
              <h2 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0">
                本地 SQLite 存储与快照恢复
              </h2>
            </div>
            <p className="text-xs text-[var(--lp-ink-secondary)] mt-1">
              所有数据均存储在本地 SQLite 单文件中。完整备份请优先使用 SQLite 快照；JSON 恢复上限为{" "}
              {formatBytes(initialState.jsonMaxBytes)}。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCreateSnapshot}
              disabled={creating}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
            >
              <HardDriveDownload className="w-4 h-4" aria-hidden="true" />
              <span>{creating ? "备份中…" : "立即备份"}</span>
            </button>

            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150 cursor-pointer"
            >
              <FileJson className="w-4 h-4 text-[var(--lp-accent)]" aria-hidden="true" />
              <span>导出 JSON</span>
            </button>

            <label className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150 cursor-pointer">
              <Upload className="w-4 h-4 text-[var(--lp-warning-fg)]" aria-hidden="true" />
              <span>{previewing ? "校验中…" : "从 JSON 恢复"}</span>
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

        {/* Storage Metadata Strip */}
        <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-canvas)] px-4 py-3 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {dbPath && (
            <div className="min-w-0">
              <div className="text-xs text-[var(--lp-ink-muted)] mb-0.5">数据库路径</div>
              <code className="font-mono text-[var(--lp-ink-primary)] block truncate" title={dbPath}>
                {dbPath}
              </code>
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs text-[var(--lp-ink-muted)] mb-0.5">快照目录</div>
            <code className="font-mono text-[var(--lp-ink-primary)] block truncate" title={backupsDir}>
              {backupsDir}
            </code>
          </div>
          <div className="min-w-0">
            <div className="text-xs text-[var(--lp-ink-muted)] mb-0.5">自动快照策略</div>
            <span
              className={`inline-flex items-center h-[22px] px-2.5 rounded-full text-xs font-medium whitespace-nowrap ${
                autoBackupEnabled
                  ? "bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)]"
                  : "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)]"
              }`}
            >
              {autoBackupEnabled
                ? `每 24 小时 · 保留最近 ${keepCount} 份`
                : "已关闭（BACKUP_ENABLED=false）"}
            </span>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-4 py-2.5 text-xs font-medium"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] px-4 py-2.5 text-xs font-medium"
        >
          {notice}
        </div>
      )}

      {/* JSON Restore Preview Comparison Card */}
      {restorePreview && (
        <section className="rounded-[var(--lp-radius-lg)] bg-[var(--lp-warning-bg)] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0">
                JSON 恢复预览：{selectedFilename}
              </h3>
              <p
                className="text-xs text-[var(--lp-ink-secondary)] mt-0.5 lp-tabular"
                suppressHydrationWarning
              >
                Schema v{restorePreview.schemaVersion} · 导出时间：
                {formatTimestamp(restorePreview.exportedAt)}
              </p>
            </div>
            <span className="inline-flex items-center h-6 px-2.5 rounded-full text-xs font-semibold bg-[var(--lp-canvas)] text-[var(--lp-warning-fg)]">
              待确认替换
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-canvas)] p-3.5 space-y-1">
              <div className="font-semibold text-[var(--lp-ink-primary)]">将导入的数据</div>
              <div className="text-[var(--lp-ink-secondary)] lp-tabular">
                {restorePreview.willImport.categories} 个分类 ·{" "}
                {restorePreview.willImport.purchases} 笔购物记录 ·{" "}
                {restorePreview.willImport.subscriptions} 项订阅 ·{" "}
                {restorePreview.willImport.charges} 笔扣款
                {restorePreview.willImport.settings > 0
                  ? ` · ${restorePreview.willImport.settings} 项设置`
                  : ""}
                {restorePreview.willImport.budgets > 0
                  ? ` · ${restorePreview.willImport.budgets} 条预算`
                  : ""}
              </div>
            </div>
            <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-canvas)] p-3.5 space-y-1">
              <div className="font-semibold text-[var(--lp-ink-primary)]">将被替换的当前数据</div>
              <div className="text-[var(--lp-ink-secondary)] lp-tabular">
                {restorePreview.currentCounts.categories} 个分类 ·{" "}
                {restorePreview.currentCounts.purchases} 笔购物记录 ·{" "}
                {restorePreview.currentCounts.subscriptions} 项订阅 ·{" "}
                {restorePreview.currentCounts.charges} 笔扣款
                {restorePreview.currentCounts.settings > 0
                  ? ` · ${restorePreview.currentCounts.settings} 项设置`
                  : ""}
                {restorePreview.currentCounts.budgets > 0
                  ? ` · ${restorePreview.currentCounts.budgets} 条预算`
                  : ""}
              </div>
            </div>
          </div>

          <p className="text-xs text-[var(--lp-warning-fg)] leading-relaxed">
            确认恢复后，系统会先自动生成一份当前数据库的 SQLite 快照，再在单个事务内替换全部数据。
          </p>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={clearPendingRestore}
              disabled={restoring}
              className="h-8 px-3.5 rounded-[var(--lp-radius-sm)] text-xs font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] hover:bg-[var(--lp-surface-hover)] cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={restoring}
              className="h-8 px-3.5 rounded-[var(--lp-radius-sm)] text-xs font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-danger-fg)] hover:brightness-95 disabled:opacity-50 cursor-pointer"
            >
              确认恢复数据
            </button>
          </div>
        </section>
      )}

      {/* Borderless Snapshot List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[14px] font-semibold text-[var(--lp-ink-primary)] m-0 lp-tabular">
            已有快照（{snapshots.length}）
          </h3>
          <button
            type="button"
            onClick={refreshBackups}
            disabled={refreshing}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-ink-secondary)] hover:bg-[var(--lp-surface)] hover:text-[var(--lp-ink-primary)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>刷新</span>
          </button>
        </div>

        {snapshots.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--lp-ink-muted)] rounded-[var(--lp-radius-md)] border border-dashed border-[var(--lp-hairline-strong)]">
            暂无快照。点击上方「立即备份」即可创建并校验第一份 SQLite 快照。
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse">
              <colgroup>
                <col className="w-[30%]" />
                <col className="w-[168px]" />
                <col className="w-[92px]" />
                <col />
                <col className="w-[144px]" />
              </colgroup>
              <thead>
                <tr className="text-xs font-semibold text-[var(--lp-ink-muted)] border-b border-[var(--lp-hairline-strong)]">
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">快照文件</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">生成时间</th>
                  <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">大小</th>
                  <th className="py-2.5 px-3 text-left align-middle whitespace-nowrap">完整性校验</th>
                  <th className="py-2.5 px-3 text-right align-middle whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((snap) => (
                  <tr
                    key={snap.filename}
                    className="h-12 border-b border-[var(--lp-hairline)] hover:bg-[var(--lp-surface)] transition-colors duration-150 text-xs"
                  >
                    <td
                      title={snap.filename}
                      className="py-2.5 px-3 text-left align-middle font-mono text-[var(--lp-ink-primary)] truncate"
                    >
                      {snap.filename}
                    </td>
                    <td
                      className="py-2.5 px-3 text-left align-middle text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap"
                      suppressHydrationWarning
                    >
                      {formatTimestamp(snap.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 text-right align-middle text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap">
                      {formatBytes(snap.sizeBytes)}
                    </td>
                    <td className="py-2.5 px-3 text-left align-middle">
                      {snap.verified ? (
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-xs font-medium bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] whitespace-nowrap shrink-0">
                            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>通过</span>
                          </span>
                          {snap.counts && (
                            <span
                              title={`${snap.counts.categories} 分类 · ${snap.counts.purchases} 购物 · ${snap.counts.subscriptions} 订阅`}
                              className="text-[var(--lp-ink-secondary)] lp-tabular truncate"
                            >
                              {snap.counts.categories} 分类 · {snap.counts.purchases} 购物 ·{" "}
                              {snap.counts.subscriptions} 订阅
                            </span>
                          )}
                        </div>
                      ) : (
                        <div
                          className="flex items-center gap-1.5 min-w-0"
                          title={snap.error ?? "完整性校验失败"}
                        >
                          <span className="inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-xs font-medium bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] whitespace-nowrap shrink-0">
                            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>异常</span>
                          </span>
                          {snap.error && (
                            <span className="text-[var(--lp-danger-fg)] truncate">
                              {snap.error}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right align-middle whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={!snap.verified || restoring || previewing}
                          className="h-7 px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-danger-fg)] hover:bg-[var(--lp-danger-bg)] disabled:opacity-40 whitespace-nowrap transition-colors duration-150 cursor-pointer"
                          onClick={() => {
                            clearPendingRestore();
                            setSnapshotTarget(snap.filename);
                            setConfirmOpen(true);
                          }}
                        >
                          恢复
                        </button>
                        <a
                          href={`/api/backups/${encodeURIComponent(snap.filename)}`}
                          download
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-accent)] bg-[var(--lp-accent-soft)] hover:bg-[#dfe8fd] whitespace-nowrap transition-colors duration-150"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>下载</span>
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
        onCancel={() => {
          setSnapshotTarget(null);
          setConfirmOpen(false);
        }}
        onConfirm={handleConfirmRestore}
      />
    </div>
  );
}
