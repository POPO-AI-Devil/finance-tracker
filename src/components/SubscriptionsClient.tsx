"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Pencil, Plus, RotateCcw } from "lucide-react";
import {
  calculateNextBillingDate,
  cycleLabel,
  formatCentsForInput,
  formatCentsToYuan,
  formatOriginalAmount,
  getTodayDateString,
  isValidDateString,
  parseYuanToCents,
  subscriptionStatusLabel,
  type BillingCycle,
  type SubscriptionStatus,
} from "@/lib/finance";
import type {
  CategoryWithUsage,
  SubscriptionItem,
  SubscriptionStatusCounts,
} from "@/lib/queries";
import {
  areSubscriptionFiltersEqual,
  buildExtendedSubscriptionsExportUrl,
  buildSubscriptionsApiQuery,
  buildSubscriptionsQueryString,
  EMPTY_SUBSCRIPTION_FILTERS,
  parseSubscriptionsUrlFilters,
  type SubscriptionFilterState,
} from "@/lib/subscription-filters";
import { BatchActionModal } from "./BatchActionModal";
import { BatchToolbar } from "./BatchToolbar";
import { CategoryBadge } from "./CategoryBadge";
import { ConfirmModal } from "./ConfirmModal";
import { emptyPayment } from "./PaymentFields";
import {
  getSubscriptionReminderBadge,
  getSubscriptionStatusPillClass,
  SubscriptionDetailDrawer,
} from "./SubscriptionDetailDrawer";
import { SubscriptionFiltersBar } from "./SubscriptionFiltersBar";
import {
  SubscriptionFormModal,
  type SubscriptionFormState,
} from "./SubscriptionFormModal";
import { useBatchActions } from "./useBatchActions";

interface SubscriptionsApiResponse {
  subscriptions: SubscriptionItem[];
  activeMonthlyTotalCents: number;
  activeCount: number;
  dueSoonCount: number;
  expiredCount: number;
  cancelledCount: number;
  counts: SubscriptionStatusCounts;
  error?: string;
}

export function getSubscriptionInitials(name: string, provider: string): string {
  const source = (provider || name || "?").trim();
  if (!source) return "?";
  const chars = Array.from(source);
  const first = chars[0] ?? "?";
  if (/^[A-Za-z0-9]$/.test(first)) {
    return chars.slice(0, 2).join("").toUpperCase();
  }
  return first;
}

export function SubscriptionsClient({
  initialSubscriptions,
  initialActiveMonthlyTotalCents,
  initialActiveCount,
  initialDueSoonCount,
  initialExpiredCount,
  initialCancelledCount,
  initialCounts,
  initialProviders,
  categories,
  initialFilters,
  initialOpenNew = false,
}: {
  initialSubscriptions: SubscriptionItem[];
  initialActiveMonthlyTotalCents: number;
  initialActiveCount: number;
  initialDueSoonCount: number;
  initialExpiredCount: number;
  initialCancelledCount: number;
  initialCounts: SubscriptionStatusCounts;
  initialProviders: string[];
  categories: CategoryWithUsage[];
  initialFilters: SubscriptionFilterState;
  initialOpenNew?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailSnapshot, setDetailSnapshot] = useState<SubscriptionItem | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const [items, setItems] = useState<SubscriptionItem[]>(initialSubscriptions);
  const [extraProviders, setExtraProviders] = useState<string[]>([]);
  const [filters, setFilters] = useState<SubscriptionFilterState>(initialFilters);
  const [activeMonthlyTotalCents, setActiveMonthlyTotalCents] = useState(
    initialActiveMonthlyTotalCents,
  );
  const [activeCount, setActiveCount] = useState(initialActiveCount);
  const [dueSoonCount, setDueSoonCount] = useState(initialDueSoonCount);
  const [expiredCount, setExpiredCount] = useState(initialExpiredCount);
  const [cancelledCount, setCancelledCount] = useState(initialCancelledCount);
  const [counts, setCounts] = useState<SubscriptionStatusCounts>(initialCounts);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const defaultCategoryId = categories[0]?.id ?? 1;
  const createEmptyForm = useCallback((): SubscriptionFormState => {
    const today = getTodayDateString();
    return {
      name: "",
      ...emptyPayment,
      autoRenew: true,
      trialEndDate: "",
      amountYuan: "",
      billingCycle: "monthly",
      intervalMonths: 2,
      startDate: today,
      nextBillingDate: calculateNextBillingDate(today, "monthly", today),
      status: "active",
      categoryId: defaultCategoryId,
      note: "",
    };
  }, [defaultCategoryId]);

  const [modalOpen, setModalOpen] = useState<boolean>(initialOpenNew);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [dateEdited, setDateEdited] = useState(false);
  const [manualNextDate, setManualNextDate] = useState(false);
  const [form, setForm] = useState<SubscriptionFormState>(createEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SubscriptionItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const deletingRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const committedFiltersRef = useRef<SubscriptionFilterState>(initialFilters);
  const lastSyncedQsRef = useRef(buildSubscriptionsQueryString(initialFilters));

  function syncUrl(nextFilters: SubscriptionFilterState, mode: "push" | "replace") {
    const qs = buildSubscriptionsQueryString(nextFilters);
    if (qs === lastSyncedQsRef.current) return;
    lastSyncedQsRef.current = qs;
    const nextUrl = `/subscriptions${qs ? `?${qs}` : ""}`;
    if (mode === "push") {
      window.history.pushState(null, "", nextUrl);
    } else {
      window.history.replaceState(null, "", nextUrl);
    }
  }

  function cancelPendingFetch() {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (abortRef.current) {
      fetchSeqRef.current += 1;
      const controller = abortRef.current;
      abortRef.current = null;
      controller.abort();
    }
  }

  async function fetchSubscriptions(nextFilters: SubscriptionFilterState) {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const seq = ++fetchSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    try {
      const res = await fetch(buildSubscriptionsApiQuery(nextFilters), {
        cache: "no-store",
        signal: controller.signal,
      });
      const data = (await res.json()) as SubscriptionsApiResponse;
      if (!res.ok) {
        throw new Error(data.error ?? "加载订阅列表失败");
      }
      if (seq !== fetchSeqRef.current || controller.signal.aborted) return;

      committedFiltersRef.current = nextFilters;
      setItems(data.subscriptions);
      setActiveMonthlyTotalCents(data.activeMonthlyTotalCents);
      setActiveCount(data.activeCount);
      setDueSoonCount(data.dueSoonCount);
      setExpiredCount(data.expiredCount);
      setCancelledCount(data.cancelledCount);
      setCounts(data.counts);
    } catch (err) {
      if (
        seq !== fetchSeqRef.current ||
        controller.signal.aborted ||
        ((err instanceof DOMException || err instanceof Error) && err.name === "AbortError")
      ) {
        return;
      }
      setError(err instanceof Error ? err.message : "加载订阅列表失败");
    } finally {
      if (seq === fetchSeqRef.current) {
        abortRef.current = null;
      }
    }
  }

  const batch = useBatchActions({
    endpointBase: "/api/subscriptions/batch",
    defaultCategoryId,
    onSuccess: async (message, meta) => {
      setNotice(message);
      if (meta?.action === "delete" && detailId !== null && meta.ids.includes(detailId)) {
        setDetailId(null);
        setDetailSnapshot(null);
      }
      await fetchSubscriptions(filters);
      router.refresh();
    },
  });

  const openAddModal = useCallback(() => {
    setDetailId(null);
    setDetailSnapshot(null);
    setEditingId(null);
    setDateEdited(false);
    setManualNextDate(false);
    setForm(createEmptyForm());
    setFormError(null);
    setModalOpen(true);
  }, [createEmptyForm]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("new")) {
      params.delete("new");
      const cleaned = parseSubscriptionsUrlFilters(params);
      const qs = buildSubscriptionsQueryString(cleaned);
      lastSyncedQsRef.current = qs;
      window.history.replaceState(null, "", `/subscriptions${qs ? `?${qs}` : ""}`);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("new") === "1") openAddModal();
      const next = parseSubscriptionsUrlFilters(params);
      const incomingQs = buildSubscriptionsQueryString(next);
      if (incomingQs === lastSyncedQsRef.current) return;
      lastSyncedQsRef.current = incomingQs;
      setFilters(next);
      batch.clearSelection();
      void fetchSubscriptions(next);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAddModal]);

  useEffect(() => {
    const incoming = parseSubscriptionsUrlFilters(searchParams);
    const incomingQs = buildSubscriptionsQueryString(incoming);
    const windowQs = buildSubscriptionsQueryString(
      parseSubscriptionsUrlFilters(new URLSearchParams(window.location.search)),
    );
    if (incomingQs !== windowQs || incomingQs === lastSyncedQsRef.current) return;
    const timer = setTimeout(() => {
      if (searchParams.get("new") === "1") openAddModal();
      lastSyncedQsRef.current = incomingQs;
      setFilters(incoming);
      batch.clearSelection();
      void fetchSubscriptions(incoming);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, openAddModal]);

  const visibleIds = items.map((item) => item.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => batch.selectedIds.includes(id));
  const someVisibleSelected = visibleIds.some((id) => batch.selectedIds.includes(id));

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate =
        someVisibleSelected && !allVisibleSelected;
    }
  }, [someVisibleSelected, allVisibleSelected]);

  function updateFiltersImmediate(patch: Partial<SubscriptionFilterState>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    setNotice(null);
    batch.clearSelection();
    syncUrl(next, "push");
    void fetchSubscriptions(next);
  }

  function updateSearchDebounced(search: string) {
    const next = { ...filters, search };
    setFilters(next);
    setNotice(null);
    batch.clearSelection();
    syncUrl(next, "replace");
    cancelPendingFetch();
    if (areSubscriptionFiltersEqual(committedFiltersRef.current, next)) {
      return;
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void fetchSubscriptions(next);
    }, 180);
  }

  function openDetailDrawer(item: SubscriptionItem) {
    setModalOpen(false);
    setDetailId(item.id);
    setDetailSnapshot(item);
  }

  function closeDetailDrawer() {
    if (deleteTarget) return;
    setDetailId(null);
    setDetailSnapshot(null);
  }

  function openEditModal(item: SubscriptionItem) {
    setDetailId(null);
    setDetailSnapshot(null);
    setEditingId(item.id);
    setDateEdited(false);
    const autoDate = calculateNextBillingDate(
      item.startDate,
      item.billingCycle,
      undefined,
      item.intervalMonths,
    );
    setManualNextDate(item.nextBillingDate !== autoDate);
    setForm({
      name: item.name,
      autoRenew: item.autoRenew,
      trialEndDate: item.trialEndDate ?? "",
      provider: item.provider,
      paymentMethod: item.paymentMethod,
      currency: item.currency,
      originalAmount: formatOriginalAmount(item.originalAmountCents, item.currency),
      amountYuan: formatCentsForInput(item.amountCents),
      billingCycle: item.billingCycle,
      intervalMonths: item.intervalMonths ?? 1,
      startDate: item.startDate,
      nextBillingDate: item.nextBillingDate,
      status: item.status,
      categoryId: item.categoryId,
      note: item.note,
    });
    setFormError(null);
    setModalOpen(true);
  }

  function updateCycleOrStart(
    nextStartDate: string,
    nextCycle: BillingCycle,
    intervalMonths = form.intervalMonths,
  ) {
    setForm((prev) => {
      let nextBillingDate = prev.nextBillingDate;
      if (!manualNextDate && isValidDateString(nextStartDate)) {
        nextBillingDate = calculateNextBillingDate(
          nextStartDate,
          nextCycle,
          undefined,
          intervalMonths || 1,
        );
      }
      return {
        ...prev,
        startDate: nextStartDate,
        billingCycle: nextCycle,
        intervalMonths,
        nextBillingDate,
      };
    });
  }

  function recalcNextBillingDate() {
    if (!isValidDateString(form.startDate)) {
      setFormError("请先选择有效的开始日期");
      return;
    }
    setManualNextDate(false);
    setDateEdited(true);
    setForm((prev) => ({
      ...prev,
      nextBillingDate: calculateNextBillingDate(
        prev.startDate,
        prev.billingCycle,
        undefined,
        prev.intervalMonths || 1,
      ),
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || submitting) return;
    setFormError(null);

    const amountCents = parseYuanToCents(form.amountYuan);
    if (amountCents === null || amountCents <= 0) {
      setFormError("请输入大于 0 的有效金额（最多两位小数）");
      requestAnimationFrame(() => formErrorRef.current?.scrollIntoView({ block: "nearest" }));
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const endpoint =
        editingId === null ? "/api/subscriptions" : `/api/subscriptions/${editingId}`;
      const method = editingId === null ? "POST" : "PATCH";

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          amountCents,
          autoRenew: form.autoRenew,
          trialEndDate: form.trialEndDate,
          currency: form.currency,
          originalAmount: form.originalAmount,
          provider: form.provider,
          paymentMethod: form.paymentMethod,
          billingCycle: form.billingCycle,
          intervalMonths: form.intervalMonths,
          startDate: form.startDate,
          nextBillingDate: form.nextBillingDate,
          ...(dateEdited ? { manualNextDate } : {}),
          status: form.status,
          categoryId: Number(form.categoryId),
          note: form.note,
        }),
      });
      const payload = (await res.json()) as {
        subscription?: SubscriptionItem;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error ?? "保存订阅失败");
      }
      if (payload.subscription?.provider) {
        const savedProvider = payload.subscription.provider;
        setExtraProviders((prev) => Array.from(new Set([...prev, savedProvider])));
      }
      await fetchSubscriptions(filters);
      router.refresh();
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存订阅失败");
      requestAnimationFrame(() => formErrorRef.current?.scrollIntoView({ block: "nearest" }));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function toggleStatus(item: SubscriptionItem) {
    if (togglingStatus) return;
    const nextStatus: SubscriptionStatus =
      item.status === "active" ? "cancelled" : "active";
    setTogglingStatus(true);
    try {
      const res = await fetch(`/api/subscriptions/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as {
        subscription?: SubscriptionItem;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "更新状态失败");
      }
      if (data.subscription && detailId === item.id) {
        setDetailSnapshot(data.subscription);
      } else if (detailId === item.id) {
        setDetailSnapshot((prev) => (prev ? { ...prev, status: nextStatus } : prev));
      }
      setNotice(
        `订阅「${item.name}」已${nextStatus === "active" ? "恢复在用" : "停用"}`,
      );
      await fetchSubscriptions(filters);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新状态失败");
    } finally {
      setTogglingStatus(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current || deleting) return;
    deletingRef.current = true;
    setDeleting(true);
    const deletedId = deleteTarget.id;
    const deletedName = deleteTarget.name;
    try {
      const res = await fetch(`/api/subscriptions/${deletedId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "删除失败");
      }
      if (detailId === deletedId) {
        setDetailId(null);
        setDetailSnapshot(null);
      }
      setDeleteTarget(null);
      setNotice(`已删除订阅「${deletedName}」`);
      await fetchSubscriptions(filters);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
      setDeleteTarget(null);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  const activeDetailSubscription =
    detailId === null
      ? null
      : (items.find((item) => item.id === detailId) ?? detailSnapshot);

  const providers = Array.from(
    new Set([...initialProviders, ...extraProviders, filters.provider].filter(Boolean)),
  ).sort();
  const hasFilters = Boolean(
    filters.provider || filters.categoryId || filters.search.trim() || filters.status !== "all",
  );
  const exportUrl = buildExtendedSubscriptionsExportUrl(filters);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3.5">
      {/* Compact LedgerPulse Page Header */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 pt-1 pb-2 border-b border-[var(--lp-hairline)]">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-[18px] font-semibold leading-[26px] tracking-[-0.015em] text-[var(--lp-ink-primary)] m-0">
            订阅管理
          </h1>
          <p className="text-[13px] text-[var(--lp-ink-secondary)] m-0">
            跟踪周期会员与云服务，点击任意行可在右侧核销扣款历史
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={exportUrl}
            download
            className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150"
          >
            <Download className="w-3.5 h-3.5 text-[var(--lp-ink-secondary)]" aria-hidden="true" />
            <span className="lp-tabular">导出 CSV（{items.length} 条）</span>
          </a>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] transition-colors duration-150 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.4]" aria-hidden="true" />
            <span>新增订阅</span>
          </button>
        </div>
      </div>

      {/* Borderless 3-Column Core KPI Strip */}
      <section
        aria-label="订阅核心指标"
        className="shrink-0 grid grid-cols-1 md:grid-cols-3 gap-6 pt-0.5 pb-4 border-b border-[var(--lp-hairline)]"
      >
        {/* Hero KPI */}
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            在用月均折算
          </span>
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="text-[30px] font-medium leading-[1.2] tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(activeMonthlyTotalCents)}
            </span>
            <span className="text-[13px] font-normal text-[var(--lp-ink-muted)]">/ 月</span>
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
            按 {activeCount} 项在用订阅周期自动折算的月均预测
          </span>
        </div>

        {/* Status Distribution KPI */}
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            订阅状态分布
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-[28px] font-medium leading-[1.2] tracking-[-0.025em] text-[var(--lp-ink-primary)] lp-tabular">
              {activeCount} 项在用
            </span>
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)] lp-tabular">
            已过期 {expiredCount} 项 · 已取消 {cancelledCount} 项 · 共 {counts.all} 项订阅
          </span>
        </div>

        {/* 7-Day Reminders KPI */}
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-[var(--lp-ink-muted)]">
            7 天内提醒
          </span>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span
              className={`text-[28px] font-medium leading-[1.2] tracking-[-0.025em] lp-tabular ${
                dueSoonCount > 0
                  ? "text-[var(--lp-danger-fg)]"
                  : "text-[var(--lp-ink-primary)]"
              }`}
            >
              {dueSoonCount} 项
            </span>
            {dueSoonCount > 0 && (
              <span className="text-xs font-semibold text-[var(--lp-warning-fg)]">
                需关注扣费与到期
              </span>
            )}
          </div>
          <span className="text-xs text-[var(--lp-ink-secondary)]">
            {dueSoonCount > 0
              ? "下方列表已以左缘琥珀指示条标出，点击可核销扣款"
              : "未来 7 天暂无扣费、试用结束或到期提醒"}
          </span>
        </div>
      </section>

      {/* Single-row Minimalist Filter Bar */}
      <div className="shrink-0">
        <SubscriptionFiltersBar
          filters={filters}
          categories={categories}
          providers={providers}
          counts={counts}
          hasFilters={hasFilters}
          searchInputRef={searchInputRef}
          onImmediateChange={updateFiltersImmediate}
          onDebouncedSearchChange={updateSearchDebounced}
          onReset={() => updateFiltersImmediate(EMPTY_SUBSCRIPTION_FILTERS)}
        />
      </div>

      {notice && (
        <div
          role="status"
          className="shrink-0 rounded-[var(--lp-radius-md)] bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] px-3.5 py-2 text-[13px] font-medium"
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="shrink-0 rounded-[var(--lp-radius-md)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3.5 py-2.5 text-[13px] font-medium"
        >
          {error}
        </div>
      )}

      {/* Soft Cobalt Batch Toolbar */}
      <BatchToolbar
        selectedCount={batch.selectedIds.length}
        entityLabel="订阅"
        categories={categories}
        targetCategoryId={batch.targetCategoryId}
        onTargetCategoryChange={batch.setTargetCategoryId}
        onUpdateCategory={batch.openUpdateCategoryPreview}
        onDelete={batch.openDeletePreview}
        onClearSelection={batch.clearSelection}
        disabled={batch.executing || batch.loadingPreview}
      />

      {/* Full-Height Subscription Ledger Card (No colspan=8 expanded rows) */}
      <div
        data-ledger-card="subscriptions"
        className="flex-1 min-h-0 flex flex-col rounded-[var(--lp-radius-lg)] border border-[var(--lp-hairline)] bg-[var(--lp-canvas)] overflow-hidden"
      >
        <div className="flex-1 min-h-0 w-full overflow-auto flex flex-col">
          <table className="w-full table-fixed border-collapse text-left">
            <colgroup>
              <col className="w-[40px]" />
              <col />
              <col className="w-[13%]" />
              <col className="w-[112px]" />
              <col className="w-[96px]" />
              <col className="w-[88px]" />
              <col className="w-[17%]" />
              <col className="w-[84px]" />
              <col className="w-[124px]" />
              <col className="w-[128px]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-[var(--lp-canvas)]">
              <tr className="shadow-[inset_0_-1px_0_var(--lp-hairline-strong)] text-xs font-semibold tracking-[0.01em] text-[var(--lp-ink-muted)]">
                <th className="pl-3 pr-2 py-2.5 text-left align-middle">
                  <input
                    ref={selectAllCheckboxRef}
                    type="checkbox"
                    aria-label="全选当前筛选订阅"
                    checked={allVisibleSelected}
                    onChange={() => batch.toggleAll(visibleIds)}
                    disabled={items.length === 0}
                    className="w-[15px] h-[15px] accent-[var(--lp-accent)] cursor-pointer align-middle"
                  />
                </th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">订阅名称</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">服务商</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">分类</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">支付方式</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">计费周期</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">下次提醒日期</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">状态</th>
                <th className="px-3 py-2.5 text-right align-middle whitespace-nowrap">周期金额</th>
                <th className="px-3 py-2.5 text-right align-middle whitespace-nowrap">操作</th>
              </tr>
            </thead>
            {items.length > 0 && (
              <tbody>
                {items.map((item) => {
                  const isCancelled = item.status === "cancelled";
                  const checked = batch.selectedIds.includes(item.id);
                  const isActiveDrawer = detailId === item.id;
                  const reminderBadge = getSubscriptionReminderBadge(item);
                  const cycleText = cycleLabel(item.billingCycle, item.intervalMonths);
                  const providerTitle = item.provider || undefined;
                  const amountTitleParts = [
                    `${formatCentsToYuan(item.amountCents)} · ${cycleText}`,
                    item.currency !== "CNY"
                      ? `原币 ${item.currency} ${formatOriginalAmount(item.originalAmountCents, item.currency)}`
                      : "",
                    item.billingCycle !== "monthly"
                      ? `折合 ${formatCentsToYuan(item.monthlyEquivalentCents)} / 月`
                      : "",
                  ].filter(Boolean);

                  return (
                    <tr
                      key={item.id}
                      onClick={() => openDetailDrawer(item)}
                      className={`h-[50px] border-b border-[var(--lp-hairline)] text-[13.5px] transition-colors duration-150 cursor-pointer ${
                        checked || isActiveDrawer
                          ? "bg-[var(--lp-accent-soft)]"
                          : "hover:bg-[var(--lp-surface)]"
                      }`}
                    >
                      <td
                        className={`pl-3 pr-2 py-2.5 text-left align-middle ${
                          item.dueSoon ? "shadow-[inset_3px_0_0_var(--lp-warning-fg)]" : ""
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`选择 ${item.name}`}
                          checked={checked}
                          onChange={() => batch.toggleOne(item.id)}
                          className="w-[15px] h-[15px] accent-[var(--lp-accent)] cursor-pointer align-middle"
                        />
                      </td>

                      <td className="px-3 py-2.5 text-left align-middle">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            aria-hidden="true"
                            className="w-7 h-7 rounded-[7px] bg-[var(--lp-surface-strong)] text-[var(--lp-ink-primary)] text-xs font-semibold inline-flex items-center justify-center shrink-0"
                          >
                            {getSubscriptionInitials(item.name, item.provider)}
                          </span>
                          <span
                            title={item.note ? `${item.name} — ${item.note}` : item.name}
                            className={`min-w-0 truncate font-medium ${
                              isCancelled
                                ? "line-through text-[var(--lp-ink-muted)]"
                                : "text-[var(--lp-ink-primary)]"
                            }`}
                          >
                            {item.name}
                          </span>
                        </div>
                      </td>

                      <td
                        title={providerTitle}
                        className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                      >
                        {item.provider || <span className="text-[var(--lp-ink-muted)]">—</span>}
                      </td>

                      <td className="px-3 py-2.5 text-left align-middle whitespace-nowrap">
                        <CategoryBadge name={item.categoryName} color={item.categoryColor} />
                      </td>

                      <td
                        title={item.paymentMethod || undefined}
                        className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                      >
                        {item.paymentMethod || <span className="text-[var(--lp-ink-muted)]">—</span>}
                      </td>

                      <td className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] whitespace-nowrap">
                        {cycleText}
                      </td>

                      <td className="px-3 py-2.5 text-left align-middle whitespace-nowrap lp-tabular">
                        <div className="flex items-center gap-2 flex-nowrap min-w-0 overflow-hidden">
                          <span className="font-medium text-[var(--lp-ink-primary)] shrink-0">
                            {item.reminderKind === "trial" && item.trialEndDate
                              ? item.trialEndDate
                              : item.nextBillingDate}
                          </span>
                          {reminderBadge && (
                            <span
                              className={`inline-flex items-center h-[22px] px-2 rounded-full text-xs font-medium whitespace-nowrap shrink-0 ${
                                reminderBadge.tone === "warning"
                                  ? "bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)] font-semibold"
                                  : "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)]"
                              }`}
                            >
                              {reminderBadge.text}
                            </span>
                          )}
                          {!reminderBadge &&
                            item.status === "active" &&
                            !item.expired &&
                            item.daysUntilNextBilling > 7 && (
                              <span
                                title={!item.autoRenew ? "到期不自动续费" : undefined}
                                className="inline-flex items-center h-[22px] px-2 rounded-full text-xs font-medium bg-[var(--lp-surface)] text-[var(--lp-ink-secondary)] whitespace-nowrap shrink-0"
                              >
                                {item.autoRenew
                                  ? `${item.daysUntilNextBilling}天后`
                                  : `${item.daysUntilNextBilling}天后 · 不续`}
                              </span>
                            )}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-left align-middle whitespace-nowrap">
                        <span
                          className={`inline-flex items-center h-[22px] px-2.5 rounded-full text-xs font-medium whitespace-nowrap ${getSubscriptionStatusPillClass(item)}`}
                        >
                          {item.inTrial && item.status === "active"
                            ? "试用中"
                            : subscriptionStatusLabel(item)}
                        </span>
                      </td>

                      <td
                        title={amountTitleParts.join(" · ")}
                        className="px-3 py-2.5 text-right align-middle font-semibold text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap"
                      >
                        {formatCentsToYuan(item.amountCents)}
                      </td>

                      <td
                        className="px-3 py-2.5 text-right align-middle whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetailDrawer(item)}
                            className={`h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] text-xs whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                              item.dueSoon
                                ? "bg-[var(--lp-accent-soft)] text-[var(--lp-accent)] font-semibold hover:bg-[#dfe8fd]"
                                : "bg-[var(--lp-surface)] text-[var(--lp-ink-secondary)] font-medium hover:bg-[var(--lp-surface-strong)] hover:text-[var(--lp-ink-primary)]"
                            }`}
                          >
                            核销/详情
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            aria-label={`编辑 ${item.name}`}
                            className="w-[26px] h-[26px] rounded-[var(--lp-radius-xs)] text-[var(--lp-ink-muted)] hover:text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface-strong)] inline-flex items-center justify-center shrink-0 transition-colors duration-150 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            )}
          </table>

          {items.length === 0 && (
            <div className="flex-1 min-h-[160px] flex items-center justify-center px-4 py-12 text-center">
              {!hasFilters ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="space-y-1">
                    <p className="text-[13.5px] font-medium text-[var(--lp-ink-primary)]">
                      还没有订阅记录
                    </p>
                    <p className="text-xs text-[var(--lp-ink-muted)]">
                      添加会员、云服务或周期扣费项目，自动汇总月均花费与 7 天提醒
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openAddModal}
                    className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] transition-colors duration-150 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.4]" aria-hidden="true" />
                    <span>新增订阅</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <div className="space-y-1">
                    <p className="text-[13.5px] font-medium text-[var(--lp-ink-primary)]">
                      没有符合当前筛选条件的订阅记录
                    </p>
                    <p className="text-xs text-[var(--lp-ink-muted)]">
                      尝试调整名称、分类、服务商或状态筛选条件，或清除筛选查看全部订阅
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateFiltersImmediate(EMPTY_SUBSCRIPTION_FILTERS)}
                    className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>清除筛选</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Floating Subscription Detail + Charge Reconciliation Drawer */}
      <SubscriptionDetailDrawer
        subscription={activeDetailSubscription}
        onClose={closeDetailDrawer}
        onEdit={openEditModal}
        onToggleStatus={(item) => void toggleStatus(item)}
        onDelete={(item) => setDeleteTarget(item)}
        onChargeChanged={() => {
          void fetchSubscriptions(filters);
          router.refresh();
        }}
        togglingStatus={togglingStatus}
        closeDisabled={Boolean(deleteTarget)}
      />

      {/* Right Floating Subscription Create / Edit Drawer */}
      <SubscriptionFormModal
        open={modalOpen}
        editingId={editingId}
        form={form}
        setForm={setForm}
        categories={categories}
        providers={providers}
        formError={formError}
        submitting={submitting}
        nameInputRef={nameInputRef}
        errorRef={formErrorRef}
        onCycleOrStartChange={updateCycleOrStart}
        onRecalcNextBillingDate={recalcNextBillingDate}
        onManualNextDateChange={(value) => {
          setDateEdited(true);
          setManualNextDate(true);
          setForm((f) => ({ ...f, nextBillingDate: value }));
        }}
        onClose={() => !submitting && setModalOpen(false)}
        onSubmit={handleSubmit}
      />

      <BatchActionModal
        open={batch.modalOpen}
        entityLabel="订阅"
        preview={batch.preview}
        loadingPreview={batch.loadingPreview}
        executing={batch.executing}
        error={batch.modalError}
        onCancel={batch.closeModal}
        onConfirm={() => void batch.confirmBatch()}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="删除订阅记录"
        description={
          deleteTarget
            ? `确定要删除订阅「${deleteTarget.name}」及全部扣款历史吗？此操作无法撤销。`
            : ""
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
