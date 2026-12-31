"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Plus, Trash2 } from "lucide-react";
import {
  formatCentsForInput,
  formatCentsToYuan,
  formatOriginalAmount,
  getCurrentYearMonth,
  getRecentYearMonths,
  getTodayDateString,
  parseYuanToCents,
} from "@/lib/finance";
import {
  applyLastPurchaseDefaults,
  resetFormForSaveAndContinue,
  type PurchaseEntryFormState,
} from "@/lib/quick-entry";
import type { CategoryWithUsage, PurchaseItem, PurchasePageResult } from "@/lib/queries";
import {
  buildPurchasesApiQuery,
  buildPurchasesExportUrl,
  buildPurchasesQueryString,
  createPurchaseFilterCoordinator,
  EMPTY_PURCHASE_FILTERS,
  parsePurchasesUrlFilters,
  validatePurchaseFilterInputs,
  type NormalizedPurchaseFilterState,
  type PurchaseFilterCoordinator,
  type PurchaseFilterState,
} from "@/lib/purchase-filter-request";
import { BatchActionModal } from "./BatchActionModal";
import { BatchToolbar } from "./BatchToolbar";
import { CategoryBadge } from "./CategoryBadge";
import { ConfirmModal } from "./ConfirmModal";
import { OPEN_NEW_PURCHASE_EVENT } from "./AppShell";
import { PaginationBar } from "./PaginationBar";
import { emptyPayment } from "./PaymentFields";
import { PurchaseFiltersBar } from "./PurchaseFiltersBar";
import { PurchaseFormModal } from "./PurchaseFormModal";
import { useBatchActions } from "./useBatchActions";

interface PurchasesApiResponse extends PurchasePageResult {
  purchases: PurchaseItem[];
  totalCents: number;
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  latestPurchase?: PurchaseItem | null;
}

export function PurchasesClient({
  initialPageData,
  initialProviders,
  initialPaymentMethods,
  initialMonths,
  initialLatestPurchase,
  categories,
  initialFilters,
  initialOpenNew = false,
}: {
  initialPageData: PurchasePageResult;
  initialProviders: string[];
  initialPaymentMethods: string[];
  initialMonths: string[];
  initialLatestPurchase: PurchaseItem | null;
  categories: CategoryWithUsage[];
  initialFilters: NormalizedPurchaseFilterState;
  initialOpenNew?: boolean;
}) {
  const searchParams = useSearchParams();
  const [pageData, setPageData] = useState<PurchasePageResult>(initialPageData);
  const [filters, setFilters] = useState<NormalizedPurchaseFilterState>(initialFilters);
  const [extraProviders, setExtraProviders] = useState<string[]>([]);
  const [extraPaymentMethods, setExtraPaymentMethods] = useState<string[]>([]);
  const [extraMonths, setExtraMonths] = useState<string[]>([]);
  const [latestPurchase, setLatestPurchase] = useState<PurchaseItem | null>(initialLatestPurchase);

  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listNotice, setListNotice] = useState<string | null>(null);
  const [filterValidationError, setFilterValidationError] = useState<string | null>(() =>
    validatePurchaseFilterInputs(initialFilters),
  );

  const defaultCategoryId = categories[0]?.id ?? 1;
  const createEmptyForm = useCallback(
    (): PurchaseEntryFormState => ({
      name: "",
      ...emptyPayment,
      amountYuan: "",
      categoryId: defaultCategoryId,
      purchaseDate: getTodayDateString(),
      channel: "淘宝",
      note: "",
    }),
    [defaultCategoryId],
  );

  const [modalOpen, setModalOpen] = useState<boolean>(initialOpenNew);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingItem, setEditingItem] = useState<PurchaseItem | null>(null);
  const [form, setForm] = useState<PurchaseEntryFormState>(createEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<PurchaseItem | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef<boolean>(false);
  const deletingRef = useRef<boolean>(false);
  const coordinatorRef = useRef<PurchaseFilterCoordinator | null>(null);
  const lastSyncedQsRef = useRef<string>(
    buildPurchasesQueryString(initialFilters, { includePagination: true }),
  );

  function syncUrlString(qs: string, mode: "push" | "replace") {
    if (qs === lastSyncedQsRef.current) return;
    lastSyncedQsRef.current = qs;
    const nextUrl = `/purchases${qs ? `?${qs}` : ""}`;
    if (mode === "push") {
      window.history.pushState(null, "", nextUrl);
    } else {
      window.history.replaceState(null, "", nextUrl);
    }
  }

  function syncUrl(nextFilters: PurchaseFilterState, mode: "push" | "replace") {
    syncUrlString(buildPurchasesQueryString(nextFilters, { includePagination: true }), mode);
  }

  function getCoordinator(): PurchaseFilterCoordinator {
    if (!coordinatorRef.current) {
      coordinatorRef.current = createPurchaseFilterCoordinator<PurchaseItem, PurchasesApiResponse>({
        initialFilters,
        debounceMs: 180,
        onUrlSync: (qs, mode) => {
          syncUrlString(qs, mode);
        },
        onValidationError: (msg) => {
          setFilterValidationError(msg);
        },
        fetchPurchases: async (nextFilters, signal) => {
          const res = await fetch(buildPurchasesApiQuery(nextFilters), {
            cache: "no-store",
            signal,
          });
          const payload = (await res.json()) as PurchasesApiResponse & { error?: string };
          if (!res.ok) {
            throw new Error(payload.error ?? "获取购物记录失败");
          }
          if (signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          return {
            items: payload.purchases,
            purchases: payload.purchases,
            totalCount: payload.totalCount,
            totalCents: payload.totalCents,
            page: payload.page,
            pageSize: payload.pageSize,
            totalPages: payload.totalPages,
            latestPurchase: payload.latestPurchase,
          };
        },
        onSuccess: (data, committed) => {
          setPageData({
            items: data.purchases,
            totalCount: data.totalCount,
            totalCents: data.totalCents,
            page: data.page,
            pageSize: data.pageSize,
            totalPages: data.totalPages,
          });
          if ("latestPurchase" in data) {
            setLatestPurchase(data.latestPurchase ?? null);
          }
          if (data.page !== (committed.page ?? 1)) {
            setFilters((prev) => {
              const patched = { ...prev, page: data.page };
              syncUrl(patched, "replace");
              return patched;
            });
          }
        },
        onError: (msg) => setListError(msg),
        onLoadingChange: (loading) => setLoadingList(loading),
      });
    }
    return coordinatorRef.current;
  }

  const batch = useBatchActions({
    endpointBase: "/api/purchases/batch",
    defaultCategoryId,
    onSuccess: async (message, meta) => {
      setListNotice(message);
      if (meta?.action === "delete" && latestPurchase && meta.ids.includes(latestPurchase.id)) {
        setLatestPurchase(null);
      }
      await getCoordinator().fetchNow(filters);
    },
  });

  const openAddModal = useCallback(() => {
    setEditingId(null);
    setEditingItem(null);
    setForm(createEmptyForm());
    setFormError(null);
    setFormNotice(null);
    setModalOpen(true);
  }, [createEmptyForm]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shouldFocusSearch = params.get("focus") === "search";
    if (params.has("new") || params.has("focus")) {
      params.delete("new");
      params.delete("focus");
      const cleaned = parsePurchasesUrlFilters(params);
      const qs = buildPurchasesQueryString(cleaned, { includePagination: true });
      lastSyncedQsRef.current = qs;
      window.history.replaceState(null, "", `/purchases${qs ? `?${qs}` : ""}`);
    }
    if (shouldFocusSearch) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, []);

  useEffect(() => {
    const handleOpenNew = () => openAddModal();
    window.addEventListener(OPEN_NEW_PURCHASE_EVENT, handleOpenNew);
    return () => {
      window.removeEventListener(OPEN_NEW_PURCHASE_EVENT, handleOpenNew);
      coordinatorRef.current?.dispose();
    };
  }, [openAddModal]);

  useEffect(() => {
    function applyFromUrl(params: URLSearchParams) {
      if (params.get("new") === "1") {
        openAddModal();
      }
      const next = parsePurchasesUrlFilters(params);
      const incomingQs = buildPurchasesQueryString(next, { includePagination: true });
      if (incomingQs === lastSyncedQsRef.current) return;
      lastSyncedQsRef.current = incomingQs;
      setFilters(next);
      setFilterValidationError(validatePurchaseFilterInputs(next));
      batch.clearSelection();
      if (!validatePurchaseFilterInputs(next)) {
        void getCoordinator().fetchNow(next);
      } else {
        getCoordinator().cancelPending();
      }
    }

    const handlePopState = () => {
      applyFromUrl(new URLSearchParams(window.location.search));
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAddModal]);

  useEffect(() => {
    const incoming = parsePurchasesUrlFilters(searchParams);
    const incomingQs = buildPurchasesQueryString(incoming, { includePagination: true });
    const windowQs = buildPurchasesQueryString(
      parsePurchasesUrlFilters(new URLSearchParams(window.location.search)),
      { includePagination: true },
    );
    if (incomingQs !== windowQs || incomingQs === lastSyncedQsRef.current) return;
    const timer = setTimeout(() => {
      if (searchParams.get("new") === "1") openAddModal();
      lastSyncedQsRef.current = incomingQs;
      setFilters(incoming);
      const validationMsg = validatePurchaseFilterInputs(incoming);
      setFilterValidationError(validationMsg);
      batch.clearSelection();
      if (!validationMsg) {
        void getCoordinator().fetchNow(incoming);
      } else {
        getCoordinator().cancelPending();
      }
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, openAddModal]);

  const items = pageData.items;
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

  function updateFilters(
    patch: Partial<NormalizedPurchaseFilterState>,
    mode: "immediate" | "debounced",
    resetPage = true,
  ) {
    const next: NormalizedPurchaseFilterState = {
      ...filters,
      ...patch,
      page: resetPage ? 1 : (patch.page ?? filters.page),
    };
    setFilters(next);
    setListNotice(null);
    batch.clearSelection();

    getCoordinator().applyChange(next, mode === "immediate" ? "push" : "replace");
  }

  function openEditModal(item: PurchaseItem) {
    setEditingId(item.id);
    setEditingItem(item);
    setForm({
      name: item.name,
      provider: item.provider,
      paymentMethod: item.paymentMethod,
      currency: item.currency,
      originalAmount: formatOriginalAmount(item.originalAmountCents, item.currency),
      amountYuan: formatCentsForInput(item.amountCents),
      categoryId: item.categoryId,
      purchaseDate: item.purchaseDate,
      channel: item.channel,
      note: item.note,
    });
    setFormError(null);
    setFormNotice(null);
    setModalOpen(true);
  }

  function handleCopyLastPurchase() {
    if (!latestPurchase) return;
    setForm((prev) =>
      applyLastPurchaseDefaults(
        prev,
        latestPurchase,
        categories.map((c) => c.id),
        defaultCategoryId,
        getTodayDateString(),
      ),
    );
    setFormError(null);
    setFormNotice("已带入上一笔分类、渠道、服务商、币种与支付方式（日期默认今天）");
    requestAnimationFrame(() => nameInputRef.current?.focus());
  }

  async function handleSubmit(saveAndContinue: boolean) {
    if (submittingRef.current || submitting) return;
    setFormError(null);
    setFormNotice(null);

    const amountCents = parseYuanToCents(form.amountYuan);
    if (amountCents === null || amountCents <= 0) {
      setFormError("请输入大于 0 的有效金额（最多两位小数，如 68.50）");
      requestAnimationFrame(() => formErrorRef.current?.scrollIntoView({ block: "nearest" }));
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const endpoint = editingId === null ? "/api/purchases" : `/api/purchases/${editingId}`;
      const method = editingId === null ? "POST" : "PATCH";

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          amountCents,
          currency: form.currency,
          originalAmount: form.originalAmount,
          provider: form.provider,
          paymentMethod: form.paymentMethod,
          categoryId: Number(form.categoryId),
          purchaseDate: form.purchaseDate,
          channel: form.channel,
          note: form.note,
        }),
      });
      const payload = (await res.json()) as { purchase?: PurchaseItem; error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "保存失败");
      }

      if (payload.purchase) {
        const saved = payload.purchase;
        if (editingId === null || latestPurchase?.id === saved.id) {
          setLatestPurchase(saved);
        }
        if (saved.provider) setExtraProviders((p) => Array.from(new Set([...p, saved.provider])));
        if (saved.paymentMethod) {
          setExtraPaymentMethods((p) => Array.from(new Set([...p, saved.paymentMethod])));
        }
        setExtraMonths((p) =>
          Array.from(new Set([...p, saved.purchaseDate.slice(0, 7)])),
        );
      }

      await getCoordinator().fetchNow(filters);

      if (saveAndContinue && editingId === null) {
        const savedName = form.name.trim();
        setForm((prev) => resetFormForSaveAndContinue(prev));
        setFormNotice(`已保存「${savedName}」，可继续录入下一笔`);
        requestAnimationFrame(() => nameInputRef.current?.focus());
      } else {
        setModalOpen(false);
        setEditingItem(null);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存失败");
      requestAnimationFrame(() => formErrorRef.current?.scrollIntoView({ block: "nearest" }));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current || deleting) return;
    deletingRef.current = true;
    setDeleting(true);
    const deletedId = deleteTarget.id;
    const deletedName = deleteTarget.name;
    try {
      const res = await fetch(`/api/purchases/${deletedId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "删除失败");
      }
      if (latestPurchase?.id === deletedId) {
        setLatestPurchase(null);
      }
      if (editingId === deletedId) {
        setModalOpen(false);
        setEditingId(null);
        setEditingItem(null);
      }
      setDeleteTarget(null);
      setListNotice(`已删除购物记录「${deletedName}」`);
      await getCoordinator().fetchNow(filters);
    } catch (err) {
      setListError(err instanceof Error ? err.message : "删除失败");
      setDeleteTarget(null);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  const providers = Array.from(
    new Set([...initialProviders, ...extraProviders, filters.provider].filter(Boolean)),
  ).sort();
  const paymentMethods = Array.from(
    new Set([...initialPaymentMethods, ...extraPaymentMethods, filters.paymentMethod].filter(Boolean)),
  ).sort();
  const availableMonths = Array.from(
    new Set([
      ...getRecentYearMonths(getCurrentYearMonth(), 12),
      ...initialMonths,
      ...extraMonths,
      ...(filters.month ? [filters.month] : []),
    ]),
  ).sort((a, b) => b.localeCompare(a));

  const hasFilters = Boolean(
    filters.month ||
      filters.categoryId ||
      filters.provider ||
      filters.paymentMethod ||
      filters.search.trim() ||
      filters.note.trim() ||
      filters.minAmount.trim() ||
      filters.maxAmount.trim() ||
      filters.startDate ||
      filters.endDate,
  );
  const exportUrl = buildPurchasesExportUrl(filters);
  const startItem = pageData.totalCount === 0 ? 0 : (pageData.page - 1) * pageData.pageSize + 1;
  const endItem = Math.min(pageData.totalCount, pageData.page * pageData.pageSize);
  const displaySummary =
    pageData.totalCount === 0
      ? "显示 0 条"
      : `显示 ${startItem}–${endItem} / ${pageData.totalCount} 条`;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3.5">
      {/* Compact LedgerPulse Page Header */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 pt-1 pb-2 border-b border-[var(--lp-hairline)]">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-[18px] font-semibold leading-[26px] tracking-[-0.015em] text-[var(--lp-ink-primary)] m-0">
            购物流水
          </h1>
          <p className="text-[13px] text-[var(--lp-ink-secondary)] lp-tabular m-0">
            共{" "}
            <strong className="font-semibold text-[var(--lp-ink-primary)]">
              {pageData.totalCount}
            </strong>{" "}
            笔记录 · 实付合计{" "}
            <strong className="font-semibold text-[var(--lp-ink-primary)]">
              {formatCentsToYuan(pageData.totalCents)}
            </strong>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {filterValidationError ? (
            <button
              type="button"
              disabled
              title={filterValidationError}
              className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-muted)] bg-[var(--lp-surface)] opacity-50 cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>导出 CSV</span>
            </button>
          ) : (
            <a
              href={exportUrl}
              download
              className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150"
            >
              <Download className="w-3.5 h-3.5 text-[var(--lp-ink-secondary)]" aria-hidden="true" />
              <span>导出 CSV</span>
            </a>
          )}
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] transition-colors duration-150 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.4]" aria-hidden="true" />
            <span>记一笔</span>
          </button>
        </div>
      </div>

      {/* Double-layer Filter Bar */}
      <div className="shrink-0">
        <PurchaseFiltersBar
          filters={filters}
          categories={categories}
          availableMonths={availableMonths}
          providers={providers}
          paymentMethods={paymentMethods}
          hasFilters={hasFilters}
          validationError={filterValidationError}
          displaySummary={displaySummary}
          searchInputRef={searchInputRef}
          onImmediateChange={(patch) => updateFilters(patch, "immediate", true)}
          onDebouncedChange={(patch) => updateFilters(patch, "debounced", true)}
          onReset={() => updateFilters(EMPTY_PURCHASE_FILTERS, "immediate", true)}
        />
      </div>

      {listNotice && (
        <div
          role="status"
          className="shrink-0 rounded-[var(--lp-radius-md)] bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] px-3.5 py-2 text-[13px] font-medium"
        >
          {listNotice}
        </div>
      )}
      {listError && (
        <div
          role="alert"
          className="shrink-0 rounded-[var(--lp-radius-md)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3.5 py-2.5 text-[13px] font-medium"
        >
          {listError}
        </div>
      )}

      {/* Soft Cobalt Batch Toolbar */}
      <BatchToolbar
        selectedCount={batch.selectedIds.length}
        entityLabel="购物记录"
        categories={categories}
        targetCategoryId={batch.targetCategoryId}
        onTargetCategoryChange={batch.setTargetCategoryId}
        onUpdateCategory={batch.openUpdateCategoryPreview}
        onDelete={batch.openDeletePreview}
        onClearSelection={batch.clearSelection}
        disabled={batch.executing || batch.loadingPreview}
      />

      {/* Full-Height Ledger Card with Sticky Pagination */}
      <div
        data-ledger-card="purchases"
        className="flex-1 min-h-0 flex flex-col rounded-[var(--lp-radius-lg)] border border-[var(--lp-hairline)] bg-[var(--lp-canvas)] overflow-hidden"
      >
        <div className="flex-1 min-h-0 w-full overflow-auto flex flex-col">
          <table className="w-full table-fixed border-collapse text-left">
            <colgroup>
              <col className="w-[40px]" />
              <col className="w-[108px]" />
              <col className="w-[20%]" />
              <col className="w-[12%]" />
              <col className="w-[112px]" />
              <col className="w-[96px]" />
              <col className="w-[96px]" />
              <col />
              <col className="w-[124px]" />
              <col className="w-[104px]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-[var(--lp-canvas)]">
              <tr className="shadow-[inset_0_-1px_0_var(--lp-hairline-strong)] text-xs font-semibold tracking-[0.01em] text-[var(--lp-ink-muted)]">
                <th className="pl-3 pr-2 py-2.5 text-left align-middle">
                  <input
                    ref={selectAllCheckboxRef}
                    type="checkbox"
                    aria-label="全选当前页购物记录"
                    checked={allVisibleSelected}
                    onChange={() => batch.toggleAll(visibleIds)}
                    disabled={items.length === 0}
                    className="w-[15px] h-[15px] accent-[var(--lp-accent)] cursor-pointer align-middle"
                  />
                </th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">日期</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">商品名称</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">商户</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">分类</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">渠道</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">支付方式</th>
                <th className="px-3 py-2.5 text-left align-middle whitespace-nowrap">备注</th>
                <th className="px-3 py-2.5 text-right align-middle whitespace-nowrap">实付金额</th>
                <th className="px-3 py-2.5 text-right align-middle whitespace-nowrap">操作</th>
              </tr>
            </thead>
            {items.length > 0 && (
              <tbody>
                {items.map((item) => {
                  const checked = batch.selectedIds.includes(item.id);
                  const merchantTitle = item.provider || undefined;
                  const amountTitle =
                    item.currency !== "CNY"
                      ? `${formatCentsToYuan(item.amountCents)}（原币 ${item.currency} ${formatOriginalAmount(item.originalAmountCents, item.currency)}）`
                      : formatCentsToYuan(item.amountCents);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => openEditModal(item)}
                      className={`h-12 border-b border-[var(--lp-hairline)] text-[13.5px] transition-colors duration-150 cursor-pointer ${
                        checked
                          ? "bg-[var(--lp-accent-soft)]"
                          : "hover:bg-[var(--lp-surface)]"
                      }`}
                    >
                      <td
                        className="pl-3 pr-2 py-2.5 text-left align-middle"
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
                      <td className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] lp-tabular whitespace-nowrap">
                        {item.purchaseDate}
                      </td>
                      <td
                        title={item.name}
                        className="px-3 py-2.5 text-left align-middle font-medium text-[var(--lp-ink-primary)] truncate"
                      >
                        {item.name}
                      </td>
                      <td
                        title={merchantTitle}
                        className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                      >
                        {item.provider || <span className="text-[var(--lp-ink-muted)]">—</span>}
                      </td>
                      <td className="px-3 py-2.5 text-left align-middle whitespace-nowrap">
                        <CategoryBadge name={item.categoryName} color={item.categoryColor} />
                      </td>
                      <td
                        title={item.channel || undefined}
                        className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                      >
                        {item.channel || <span className="text-[var(--lp-ink-muted)]">—</span>}
                      </td>
                      <td
                        title={item.paymentMethod || undefined}
                        className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                      >
                        {item.paymentMethod || <span className="text-[var(--lp-ink-muted)]">—</span>}
                      </td>
                      <td
                        title={item.note || undefined}
                        className="px-3 py-2.5 text-left align-middle text-[var(--lp-ink-secondary)] truncate"
                      >
                        {item.note || <span className="text-[var(--lp-ink-muted)]">—</span>}
                      </td>
                      <td
                        title={amountTitle}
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
                            onClick={() => openEditModal(item)}
                            aria-label={`编辑 ${item.name}`}
                            className="h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-medium text-[var(--lp-ink-secondary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-strong)] hover:text-[var(--lp-ink-primary)] whitespace-nowrap transition-colors duration-150 cursor-pointer"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            aria-label={`删除 ${item.name}`}
                            className="w-[26px] h-[26px] rounded-[var(--lp-radius-xs)] text-[var(--lp-ink-muted)] hover:text-[var(--lp-danger-fg)] hover:bg-[var(--lp-danger-bg)] inline-flex items-center justify-center shrink-0 transition-colors duration-150 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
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
            <div className="flex-1 min-h-[160px] flex items-center justify-center px-4 py-12 text-center text-[13.5px] text-[var(--lp-ink-secondary)]">
              {loadingList
                ? "正在加载购物记录..."
                : hasFilters
                  ? "没有符合当前筛选条件的购物记录"
                  : "暂无购物记录，点击右上角「+ 记一笔」开始记账"}
            </div>
          )}
        </div>

        {/* Sticky Bottom Pagination */}
        <PaginationBar
          page={pageData.page}
          pageSize={pageData.pageSize}
          totalCount={pageData.totalCount}
          totalPages={pageData.totalPages}
          loading={loadingList}
          onPageChange={(nextPage) => updateFilters({ page: nextPage }, "immediate", false)}
          onPageSizeChange={(nextPageSize) =>
            updateFilters({ pageSize: nextPageSize, page: 1 }, "immediate", false)
          }
        />
      </div>

      {/* Right Floating Entry / Edit Drawer */}
      <PurchaseFormModal
        open={modalOpen}
        editingId={editingId}
        form={form}
        setForm={setForm}
        categories={categories}
        providers={providers}
        hasLatestPurchase={Boolean(latestPurchase)}
        formError={formError}
        formNotice={formNotice}
        submitting={submitting}
        closeDisabled={Boolean(deleteTarget)}
        nameInputRef={nameInputRef}
        errorRef={formErrorRef}
        onCopyLastPurchase={handleCopyLastPurchase}
        onDelete={editingItem ? () => setDeleteTarget(editingItem) : undefined}
        onClose={() => !submitting && !deleteTarget && setModalOpen(false)}
        onSubmit={(saveAndContinue) => void handleSubmit(saveAndContinue)}
      />

      <BatchActionModal
        open={batch.modalOpen}
        entityLabel="购物记录"
        preview={batch.preview}
        loadingPreview={batch.loadingPreview}
        executing={batch.executing}
        error={batch.modalError}
        onCancel={batch.closeModal}
        onConfirm={() => void batch.confirmBatch()}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="删除购物记录"
        description={
          deleteTarget
            ? `确定要删除「${deleteTarget.name}」（${formatCentsToYuan(deleteTarget.amountCents)}）吗？此操作无法撤销。`
            : ""
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
