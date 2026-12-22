"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { COMMON_CHANNELS } from "@/db/presets";
import {
  formatCentsForInput,
  formatOriginalAmount,
  formatCentsToYuan,
  getCurrentYearMonth,
  getRecentYearMonths,
  getTodayDateString,
  parseYuanToCents,
} from "@/lib/finance";
import type { CategoryWithUsage, PurchaseItem } from "@/lib/queries";
import { CategoryBadge } from "./CategoryBadge";
import { PaymentFields, ProviderFilter, emptyPayment, type PaymentForm } from "./PaymentFields";
import { ConfirmModal } from "./ConfirmModal";

interface PurchaseFormState extends PaymentForm {
  name: string;
  amountYuan: string;
  categoryId: number;
  purchaseDate: string;
  channel: string;
  note: string;
}

export function PurchasesClient({
  initialPurchases,
  initialProviders,
  categories,
  initialOpenNew = false,
}: {
  initialPurchases: PurchaseItem[];
  initialProviders: string[];
  categories: CategoryWithUsage[];
  initialOpenNew?: boolean;
}) {
  const router = useRouter();
  const [provider, setProvider] = useState("");
  const [records, setItems] = useState<PurchaseItem[]>(initialPurchases);
  const providers = Array.from(new Set([...initialProviders, ...records.map(item => item.provider), provider].filter(Boolean)));
  const items = records.filter(item => !provider || item.provider === provider);
  const [monthFilter, setMonthFilter] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const lastFetchedFiltersRef = useRef({
    month: "",
    categoryId: "",
    search: "",
  });
  const abortControllerRef = useRef<AbortController | null>(null);

  const defaultCategoryId = categories[0]?.id ?? 1;

  const createEmptyForm = (): PurchaseFormState => ({
    name: "",
    ...emptyPayment,
    amountYuan: "",
    categoryId: defaultCategoryId,
    purchaseDate: getTodayDateString(),
    channel: "淘宝",
    note: "",
  });

  const [modalOpen, setModalOpen] = useState<boolean>(initialOpenNew);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<PurchaseFormState>(createEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [deleteTarget, setDeleteTarget] = useState<PurchaseItem | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  // Build selectable month list from existing data + recent 12 months
  const currentMonth = getCurrentYearMonth();
  const availableMonths = Array.from(
    new Set([
      ...getRecentYearMonths(currentMonth, 12),
      ...initialPurchases.map((p) => p.purchaseDate.slice(0, 7)),
      ...items.map((p) => p.purchaseDate.slice(0, 7)),
    ]),
  ).sort((a, b) => b.localeCompare(a));

  async function fetchPurchases(nextFilters: {
    month: string;
    categoryId: string;
    search: string;
  }) {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoadingList(true);
    setListError(null);
    try {
      const params = new URLSearchParams();
      if (nextFilters.month) params.set("month", nextFilters.month);
      if (nextFilters.categoryId) params.set("categoryId", nextFilters.categoryId);
      if (nextFilters.search.trim()) params.set("search", nextFilters.search.trim());
      const qs = params.toString();
      const res = await fetch(`/api/purchases${qs ? `?${qs}` : ""}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error("获取购物记录失败");
      }
      const data = (await res.json()) as { purchases: PurchaseItem[] };
      lastFetchedFiltersRef.current = nextFilters;
      setItems(data.purchases);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setListError(err instanceof Error ? err.message : "获取购物记录失败");
    } finally {
      if (abortControllerRef.current === controller) {
        setLoadingList(false);
      }
    }
  }

  // Skip initial SSR-hydrated render (even under Strict Mode double-mount);
  // debounce search and abort stale requests when filters actually change.
  useEffect(() => {
    const last = lastFetchedFiltersRef.current;
    if (
      last.month === monthFilter &&
      last.categoryId === categoryFilter &&
      last.search === searchInput
    ) {
      return;
    }
    const timer = setTimeout(() => {
      void fetchPurchases({
        month: monthFilter,
        categoryId: categoryFilter,
        search: searchInput,
      });
    }, 180);
    return () => clearTimeout(timer);
  }, [monthFilter, categoryFilter, searchInput]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  function closeModal() {
    setModalOpen(false);
    if (initialOpenNew) {
      router.replace("/purchases", { scroll: false });
    }
  }

  function openAddModal() {
    setEditingId(null);
    setForm(createEmptyForm());
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(item: PurchaseItem) {
    setEditingId(item.id);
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
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const amountCents = parseYuanToCents(form.amountYuan);
    if (amountCents === null || amountCents <= 0) {
      setFormError("请输入大于 0 的有效金额（最多两位小数，如 68.50）");
      return;
    }

    setSubmitting(true);
    try {
      const endpoint =
        editingId === null ? "/api/purchases" : `/api/purchases/${editingId}`;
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
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "保存失败");
      }

      await fetchPurchases({
        month: monthFilter,
        categoryId: categoryFilter,
        search: searchInput,
      });
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/purchases/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "删除失败");
      }
      setDeleteTarget(null);
      await fetchPurchases({
        month: monthFilter,
        categoryId: categoryFilter,
        search: searchInput,
      });
    } catch (err) {
      setListError(err instanceof Error ? err.message : "删除失败");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0);
  const hasFilters = Boolean(provider || monthFilter || categoryFilter || searchInput.trim());

  const exportParams = new URLSearchParams();
  if (provider) exportParams.set("provider", provider);
  if (monthFilter) exportParams.set("month", monthFilter);
  if (categoryFilter) exportParams.set("categoryId", categoryFilter);
  if (searchInput.trim()) exportParams.set("search", searchInput.trim());
  const exportUrl = `/api/export/purchases${exportParams.toString() ? `?${exportParams.toString()}` : ""}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">购物记录</h1>
          <p className="text-sm text-slate-500 mt-1">
            共 <span className="font-semibold text-slate-700">{items.length}</span> 笔记录 · 合计{" "}
            <span className="font-semibold text-slate-900 tabular-nums">
              {formatCentsToYuan(totalCents)}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <a
            href={exportUrl}
            download
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs"
          >
            <Download className="w-4 h-4 text-slate-500" />
            <span>导出 CSV</span>
          </a>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>新增购物记录</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="filter-month" className="text-xs font-medium text-slate-500">
            月份
          </label>
          <select
            id="filter-month"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="h-9 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">全部月份</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="filter-category" className="text-xs font-medium text-slate-500">
            分类
          </label>
          <select
            id="filter-category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-9 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">全部分类</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="按名称搜索购物记录"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="按商品名称搜索..."
            className="w-full h-9 pl-9 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <ProviderFilter values={providers} value={provider} onChange={setProvider} />
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setProvider("");
              setMonthFilter("");
              setCategoryFilter("");
              setSearchInput("");
            }}
            className="inline-flex items-center gap-1 h-9 px-3 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重置</span>
          </button>
        )}
      </div>

      {listError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {listError}
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50/90 border-b border-slate-200 text-xs font-semibold text-slate-500">
            <tr>
              <th className="px-4 py-3.5 w-28">日期</th>
              <th className="px-4 py-3.5">商品名称</th>
              <th className="px-4 py-3.5 w-24">分类</th>
              <th className="px-4 py-3.5 w-24">购买渠道</th>
              <th className="px-4 py-3.5 w-28 text-right">金额</th>
              <th className="px-4 py-3.5">备注</th>
              <th className="px-4 py-3.5 w-24 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-14 text-center text-slate-400">
                  {loadingList
                    ? "正在加载购物记录..."
                    : hasFilters
                      ? "没有符合当前筛选条件的购物记录"
                      : "暂无购物记录，点击右上角「新增购物记录」开始记账"}
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-4 py-3.5 text-slate-600 tabular-nums whitespace-nowrap">
                    {item.purchaseDate}
                  </td>
                  <td className="px-4 py-3.5 font-medium text-slate-900">
                    {item.name}
                    <div className="text-xs font-normal text-slate-500 mt-1 break-all">
                      {[item.provider, item.paymentMethod].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <CategoryBadge name={item.categoryName} color={item.categoryColor} />
                  </td>
                  <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                    {item.channel || <span className="text-slate-300">-</span>}
                  </td>
                  <td className="px-4 py-3.5 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    {formatCentsToYuan(item.amountCents)}
                    {item.currency !== "CNY" && <div className="text-xs font-normal text-slate-500">{item.currency} {formatOriginalAmount(item.originalAmountCents, item.currency)}</div>}
                  </td>
                  <td className="px-4 py-3.5 text-slate-500 max-w-xs truncate">
                    {item.note || <span className="text-slate-300">-</span>}
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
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
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purchase-modal-title"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[94dvh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 id="purchase-modal-title" className="text-lg font-semibold text-slate-900">
                {editingId === null ? "新增购物记录" : "编辑购物记录"}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="关闭弹窗"
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              {formError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  {formError}
                </div>
              )}

              <div>
                <label htmlFor="purchase-name" className="block text-xs font-medium text-slate-700 mb-1">
                  商品名称 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="purchase-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="例如：精品咖啡豆、机械键盘..."
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <PaymentFields form={form} suggestions={providers} update={fields => setForm(f => ({ ...f, ...fields }))} />

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="purchase-amount" className="block text-xs font-medium text-slate-700 mb-1">
                    实付人民币金额（元） <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="purchase-amount"
                    type="text"
                    inputMode="decimal"
                    required
                    value={form.amountYuan}
                    onChange={(e) => setForm((f) => ({ ...f, amountYuan: e.target.value }))}
                    placeholder="0.00"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label htmlFor="purchase-date" className="block text-xs font-medium text-slate-700 mb-1">
                    日期 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="purchase-date"
                    type="date"
                    required
                    value={form.purchaseDate}
                    onChange={(e) => setForm((f) => ({ ...f, purchaseDate: e.target.value }))}
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="purchase-category" className="block text-xs font-medium text-slate-700 mb-1">
                    分类 <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="purchase-category"
                    value={form.categoryId}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, categoryId: Number(e.target.value) }))
                    }
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="purchase-channel" className="block text-xs font-medium text-slate-700 mb-1">
                    购买渠道
                  </label>
                  <input
                    id="purchase-channel"
                    type="text"
                    value={form.channel}
                    onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))}
                    placeholder="淘宝 / 京东 / 线下..."
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {COMMON_CHANNELS.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, channel: ch }))}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                      form.channel === ch
                        ? "bg-indigo-50 border-indigo-300 text-indigo-700"
                        : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="purchase-note" className="block text-xs font-medium text-slate-700 mb-1">
                  备注
                </label>
                <textarea
                  id="purchase-note"
                  rows={2}
                  value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="可选，记录购买型号、规格或优惠信息"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting ? "保存中..." : editingId === null ? "确认添加" : "保存修改"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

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
