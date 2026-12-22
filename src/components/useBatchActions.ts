"use client";

import { useState } from "react";
import type { BatchPreviewResult } from "@/lib/batch";

export function useBatchActions({
  endpointBase,
  defaultCategoryId,
  onSuccess,
}: {
  endpointBase: "/api/purchases/batch" | "/api/subscriptions/batch";
  defaultCategoryId: number;
  onSuccess: (
    message: string,
    meta?: { action: "updateCategory" | "delete"; ids: number[] },
  ) => Promise<void> | void;
}) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [targetCategoryId, setTargetCategoryId] = useState<number>(defaultCategoryId);
  const [modalOpen, setModalOpen] = useState(false);
  const [preview, setPreview] = useState<BatchPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    { action: "updateCategory"; categoryId: number } | { action: "delete" } | null
  >(null);

  function toggleOne(id: number) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleAll(visibleIds: number[]) {
    setSelectedIds((prev) => {
      const allSelected =
        visibleIds.length > 0 && visibleIds.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !visibleIds.includes(id));
      }
      const next = new Set(prev);
      for (const id of visibleIds) next.add(id);
      return Array.from(next);
    });
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  async function openPreview(
    actionPayload: { action: "updateCategory"; categoryId: number } | { action: "delete" },
  ) {
    if (selectedIds.length === 0) return;
    setPendingAction(actionPayload);
    setPreview(null);
    setModalError(null);
    setLoadingPreview(true);
    setModalOpen(true);

    try {
      const res = await fetch(`${endpointBase}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...actionPayload,
          ids: selectedIds,
        }),
      });
      const data = (await res.json()) as BatchPreviewResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "预览批量操作失败");
      }
      setPreview(data);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "预览批量操作失败");
    } finally {
      setLoadingPreview(false);
    }
  }

  async function confirmBatch() {
    if (!pendingAction || selectedIds.length === 0) return;
    setExecuting(true);
    setModalError(null);
    try {
      const res = await fetch(endpointBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...pendingAction,
          ids: selectedIds,
          ...(pendingAction.action === "delete" ? { confirm: true } : {}),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        updatedCount?: number;
        deletedCount?: number;
        categoryName?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "批量操作执行失败");
      }
      const message =
        pendingAction.action === "updateCategory"
          ? `已将 ${data.updatedCount ?? selectedIds.length} 条记录修改为「${data.categoryName ?? ""}」`
          : `已永久删除 ${data.deletedCount ?? selectedIds.length} 条记录`;
      const executedIds = [...selectedIds];
      const executedAction = pendingAction.action;
      setModalOpen(false);
      setPreview(null);
      setPendingAction(null);
      setSelectedIds([]);
      await onSuccess(message, { action: executedAction, ids: executedIds });
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "批量操作执行失败");
    } finally {
      setExecuting(false);
    }
  }

  function closeModal() {
    if (executing) return;
    setModalOpen(false);
    setPreview(null);
    setModalError(null);
    setPendingAction(null);
  }

  return {
    selectedIds,
    targetCategoryId,
    setTargetCategoryId,
    modalOpen,
    preview,
    loadingPreview,
    executing,
    modalError,
    toggleOne,
    toggleAll,
    clearSelection,
    openUpdateCategoryPreview: () =>
      void openPreview({ action: "updateCategory", categoryId: targetCategoryId }),
    openDeletePreview: () => void openPreview({ action: "delete" }),
    confirmBatch,
    closeModal,
  };
}
