"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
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
import { ChargeHistory } from "./ChargeHistory";
import { ConfirmModal } from "./ConfirmModal";
import { OPEN_NEW_SUBSCRIPTION_EVENT } from "./KeyboardShortcuts";
import { emptyPayment } from "./PaymentFields";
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
  const searchParams = useSearchParams();
  const [expanded, setExpanded] = useState<number | null>(null);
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
    onSuccess: async (message) => {
      setNotice(message);
      await fetchSubscriptions(filters);
    },
  });

  const openAddModal = useCallback(() => {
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
    const handleOpenNew = () => openAddModal();
    window.addEventListener(OPEN_NEW_SUBSCRIPTION_EVENT, handleOpenNew);
    return () => {
      window.removeEventListener(OPEN_NEW_SUBSCRIPTION_EVENT, handleOpenNew);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, [openAddModal]);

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

  function openEditModal(item: SubscriptionItem) {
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
      return { ...prev, startDate: nextStartDate, billingCycle: nextCycle, intervalMonths, nextBillingDate };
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
    const nextStatus: SubscriptionStatus =
      item.status === "active" ? "cancelled" : "active";
    try {
      const res = await fetch(`/api/subscriptions/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "更新状态失败");
      }
      await fetchSubscriptions(filters);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新状态失败");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current || deleting) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      const res = await fetch(`/api/subscriptions/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "删除失败");
      }
      setDeleteTarget(null);
      await fetchSubscriptions(filters);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
      setDeleteTarget(null);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  const providers = Array.from(
    new Set([...initialProviders, ...extraProviders, filters.provider].filter(Boolean)),
  ).sort();
  const hasFilters = Boolean(
    filters.provider || filters.categoryId || filters.search.trim() || filters.status !== "all",
  );
  const exportUrl = buildExtendedSubscriptionsExportUrl(filters);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">订阅管理</h1>
          <p className="text-sm text-slate-500 mt-1">
            跟踪会员与服务，查看未来 7 天的扣费、试用结束和到期提醒
          </p>
        </div>

        <div className="flex items-center gap-3">
          <a
            href={exportUrl}
            download
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs"
          >
            <Download className="w-4 h-4 text-slate-500" />
            <span>导出 CSV（{items.length} 条）</span>
          </a>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>新增订阅</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-5">
        <div className="bg-gradient-to-br from-indigo-600 to-indigo-700 text-white rounded-xl p-5 shadow-sm">
          <div className="text-xs font-medium text-indigo-100">在用订阅每月合计（折算）</div>
          <div className="mt-2 text-3xl font-bold tabular-nums">
            {formatCentsToYuan(activeMonthlyTotalCents)}
            <span className="text-sm font-normal text-indigo-200 ml-1.5">/ 月</span>
          </div>
          <div className="mt-2 text-xs text-indigo-100/90">
            按 {activeCount} 项在用订阅统计（预测值）
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>订阅状态概览</span>
            <CalendarClock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {activeCount} 项在用
          </div>
          <div className="mt-2 text-xs text-slate-500">
            已过期 {expiredCount} 项 · 已取消 {cancelledCount} 项 · 共 {counts.all} 项
          </div>
        </div>

        <div
          className={`rounded-xl p-5 border shadow-2xs ${
            dueSoonCount > 0 ? "bg-amber-50 border-amber-200" : "bg-white border-slate-200"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium">
            <span className={dueSoonCount > 0 ? "text-amber-800" : "text-slate-500"}>
              7 天内订阅提醒
            </span>
            <AlertTriangle
              className={`w-4 h-4 ${dueSoonCount > 0 ? "text-amber-600" : "text-slate-400"}`}
            />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${
              dueSoonCount > 0 ? "text-amber-900" : "text-slate-900"
            }`}
          >
            {dueSoonCount} 项
          </div>
          <div className={`mt-2 text-xs ${dueSoonCount > 0 ? "text-amber-700" : "text-slate-500"}`}>
            {dueSoonCount > 0
              ? "下方列表已标出扣费、试用结束和到期提醒"
              : "未来 7 天暂无订阅提醒"}
          </div>
        </div>
      </div>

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

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700"
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {error}
        </div>
      )}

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

      <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50/90 border-b border-slate-200 text-xs font-semibold text-slate-500">
            <tr>
              <th className="pl-4 pr-2 py-3.5 w-10">
                <input
                  ref={selectAllCheckboxRef}
                  type="checkbox"
                  aria-label="全选当前筛选订阅"
                  checked={allVisibleSelected}
                  onChange={() => batch.toggleAll(visibleIds)}
                  disabled={items.length === 0}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
              </th>
              <th className="px-4 py-3.5 min-w-[160px]">订阅名称</th>
              <th className="px-4 py-3.5 w-24">分类</th>
              <th className="px-4 py-3.5 w-32">金额 / 周期</th>
              <th className="px-4 py-3.5 w-28">开始日期</th>
              <th className="px-4 py-3.5 w-36">下次提醒日期</th>
              <th className="px-4 py-3.5 w-20">状态</th>
              <th className="px-4 py-3.5 w-32 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-5 py-14 text-center">
                  {!hasFilters ? (
                    <div className="flex flex-col items-center gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-slate-700">还没有订阅记录</p>
                        <p className="text-xs text-slate-400">
                          添加会员、云服务或周期扣费项目，自动汇总月均花费与 7 天提醒
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={openAddModal}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs"
                      >
                        <Plus className="w-4 h-4" />
                        <span>新增订阅</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-slate-700">
                          没有符合当前筛选条件的订阅记录
                        </p>
                        <p className="text-xs text-slate-400">
                          尝试调整名称、分类、服务商或状态筛选条件，或清除筛选查看全部订阅
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => updateFiltersImmediate(EMPTY_SUBSCRIPTION_FILTERS)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>清除筛选</span>
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const isCancelled = item.status === "cancelled";
                const checked = batch.selectedIds.includes(item.id);
                return (
                  <Fragment key={item.id}>
                    <tr
                      className={`transition-colors ${
                        checked
                          ? "bg-indigo-50/50 hover:bg-indigo-50/70"
                          : item.dueSoon
                            ? "bg-amber-50/85 hover:bg-amber-100/60 border-l-4 border-l-amber-500"
                            : isCancelled
                              ? "bg-slate-50/40 text-slate-400 hover:bg-slate-50"
                              : "hover:bg-slate-50/70"
                      }`}
                    >
                      <td className="pl-4 pr-2 py-3.5">
                        <input
                          type="checkbox"
                          aria-label={`选择 ${item.name}`}
                          checked={checked}
                          onChange={() => batch.toggleOne(item.id)}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </td>
                      <td className="px-4 py-3.5">
                        <div
                          className={`font-medium ${
                            isCancelled ? "text-slate-500 line-through" : "text-slate-900"
                          }`}
                        >
                          {item.name}
                          <div className="text-xs font-normal text-slate-500 mt-1 break-all">
                            {[item.provider, item.paymentMethod].filter(Boolean).join(" · ")}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-expanded={expanded === item.id}
                          className="text-xs text-indigo-600 mt-1 hover:underline"
                          onClick={() => setExpanded(expanded === item.id ? null : item.id)}
                        >
                          {expanded === item.id ? "收起扣款历史" : "查看扣款历史"}
                        </button>
                        {!item.autoRenew && <div className="text-xs text-amber-700">到期不续</div>}
                        {item.note && (
                          <div className="text-xs text-slate-400 mt-0.5 truncate max-w-xs">
                            {item.note}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <CategoryBadge name={item.categoryName} color={item.categoryColor} />
                      </td>
                      <td className="px-4 py-3.5 tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {formatCentsToYuan(item.amountCents)}
                          <span className="text-xs font-normal text-slate-500 ml-1">
                            · {cycleLabel(item.billingCycle, item.intervalMonths)}
                          </span>
                        </div>
                        {item.currency !== "CNY" && (
                          <div className="text-xs text-slate-500">
                            {item.currency}{" "}
                            {formatOriginalAmount(item.originalAmountCents, item.currency)}
                          </div>
                        )}
                        {item.billingCycle !== "monthly" && (
                          <div className="text-xs text-slate-400">
                            折合 {formatCentsToYuan(item.monthlyEquivalentCents)} / 月
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 tabular-nums whitespace-nowrap">
                        {item.startDate}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-2 tabular-nums">
                          <span
                            className={`font-medium ${
                              item.dueSoon ? "text-amber-950" : "text-slate-700"
                            }`}
                          >
                            {item.reminderKind === "trial"
                              ? `试用至 ${item.trialEndDate}`
                              : item.nextBillingDate}
                          </span>
                          {item.dueSoon && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500 text-white">
                              {item.reminderKind === "trial"
                                ? "试用即将结束"
                                : item.reminderKind === "expiry"
                                  ? "到期不续"
                                  : item.daysUntilNextBilling === 0
                                    ? "今日扣费"
                                    : `${item.daysUntilNextBilling}天后扣费`}
                            </span>
                          )}
                          {!item.dueSoon &&
                            item.status === "active" &&
                            item.daysUntilNextBilling > 7 && (
                              <span className="text-xs text-slate-400">
                                {item.daysUntilNextBilling}天后
                              </span>
                            )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            item.status === "active" && !item.expired
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-slate-100 text-slate-500 border border-slate-200"
                          }`}
                        >
                          {subscriptionStatusLabel(item)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleStatus(item)}
                            className="px-2 py-1 text-xs font-medium rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            {item.status === "active" ? "取消" : "恢复"}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            aria-label={`编辑 ${item.name}`}
                            className="p-1.5 rounded-md text-slate-500 hover:text-indigo-600 hover:bg-indigo-50"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            aria-label={`删除 ${item.name}`}
                            className="p-1.5 rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded === item.id && (
                      <tr>
                        <td colSpan={8} className="bg-slate-50 px-5 py-3 text-xs text-slate-700">
                          <ChargeHistory id={item.id} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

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
