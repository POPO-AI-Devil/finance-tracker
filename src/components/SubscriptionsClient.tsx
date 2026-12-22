"use client";

import { ChargeHistory } from "./ChargeHistory";
import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  buildSubscriptionsExportUrl,
  calculateNextBillingDate,
  cycleLabel,
  subscriptionStatusLabel,
  formatCentsForInput,
  formatOriginalAmount,
  formatCentsToYuan,
  getSubscriptionEmptyState,
  getTodayDateString,
  isValidDateString,
  matchesSubscriptionFilter,
  parseYuanToCents,
  type BillingCycle,
  type SubscriptionStatus,
  type SubscriptionStatusFilter,
} from "@/lib/finance";
import type { CategoryWithUsage, SubscriptionItem } from "@/lib/queries";
import { CategoryBadge } from "./CategoryBadge";
import { PaymentFields, ProviderFilter, emptyPayment, type PaymentForm } from "./PaymentFields";
import { ConfirmModal } from "./ConfirmModal";

interface SubscriptionFormState extends PaymentForm {
  name: string;
  autoRenew: boolean;
  trialEndDate: string;
  amountYuan: string;
  billingCycle: BillingCycle;
  intervalMonths: number;
  startDate: string;
  nextBillingDate: string;
  status: SubscriptionStatus;
  categoryId: number;
  note: string;
}

type StatusFilter = SubscriptionStatusFilter;

export function SubscriptionsClient({
  initialSubscriptions,
  initialActiveMonthlyTotalCents,
  initialActiveCount,
  initialDueSoonCount,
  initialProviders,
  categories,
  initialOpenNew = false,
}: {
  initialSubscriptions: SubscriptionItem[];
  initialActiveMonthlyTotalCents: number;
  initialActiveCount: number;
  initialDueSoonCount: number;
  initialProviders: string[];
  categories: CategoryWithUsage[];
  initialOpenNew?: boolean;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<number | null>(null);
  const [provider, setProvider] = useState("");
  const [records, setItems] = useState<SubscriptionItem[]>(initialSubscriptions);
  const providers = Array.from(new Set([...initialProviders, ...records.map(item => item.provider), provider].filter(Boolean)));
  const items = records.filter(item => !provider || item.provider === provider);
  const [allActiveMonthlyTotalCents, setActiveMonthlyTotalCents] = useState<number>(
    initialActiveMonthlyTotalCents,
  );
  const [allActiveCount, setActiveCount] = useState<number>(initialActiveCount);
  const [allDueSoonCount, setDueSoonCount] = useState<number>(initialDueSoonCount);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [error, setError] = useState<string | null>(null);

  const defaultCategoryId = categories[0]?.id ?? 1;

  const createEmptyForm = (): SubscriptionFormState => {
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
  };

  const [modalOpen, setModalOpen] = useState<boolean>(initialOpenNew);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [dateEdited, setDateEdited] = useState(false);
  const [manualNextDate, setManualNextDate] = useState<boolean>(false);
  const [form, setForm] = useState<SubscriptionFormState>(createEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [deleteTarget, setDeleteTarget] = useState<SubscriptionItem | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  async function refreshSubscriptions() {
    setError(null);
    try {
      const res = await fetch("/api/subscriptions", { cache: "no-store" });
      if (!res.ok) {
        throw new Error("加载订阅列表失败");
      }
      const data = (await res.json()) as {
        subscriptions: SubscriptionItem[];
        activeMonthlyTotalCents: number;
        activeCount: number;
        dueSoonCount: number;
      };
      setItems(data.subscriptions);
      setActiveMonthlyTotalCents(data.activeMonthlyTotalCents);
      setActiveCount(data.activeCount);
      setDueSoonCount(data.dueSoonCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载订阅列表失败");
    }
  }

  function closeModal() {
    setModalOpen(false);
    if (initialOpenNew) {
      router.replace("/subscriptions", { scroll: false });
    }
  }

  function openAddModal() {
    setEditingId(null);
    setDateEdited(false);
    setManualNextDate(false);
    setForm(createEmptyForm());
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(item: SubscriptionItem) {
    setEditingId(item.id);
    setDateEdited(false);
    const autoDate = calculateNextBillingDate(item.startDate, item.billingCycle, undefined, item.intervalMonths);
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

  function updateCycleOrStart(nextStartDate: string, nextCycle: BillingCycle, intervalMonths = form.intervalMonths) {
    setForm((prev) => {
      let nextBillingDate = prev.nextBillingDate;
      if (!manualNextDate && isValidDateString(nextStartDate)) {
        nextBillingDate = calculateNextBillingDate(nextStartDate, nextCycle, undefined, intervalMonths || 1);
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
      nextBillingDate: calculateNextBillingDate(prev.startDate, prev.billingCycle, undefined, prev.intervalMonths || 1),
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const amountCents = parseYuanToCents(form.amountYuan);
    if (amountCents === null || amountCents <= 0) {
      setFormError("请输入大于 0 的有效金额（最多两位小数）");
      return;
    }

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
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "保存订阅失败");
      }

      await refreshSubscriptions();
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存订阅失败");
    } finally {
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
      await refreshSubscriptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新状态失败");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/subscriptions/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "删除失败");
      }
      setDeleteTarget(null);
      await refreshSubscriptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const filteredItems = items.filter((item) =>
    matchesSubscriptionFilter(item, { status: statusFilter }),
  );
  const exportUrl = buildSubscriptionsExportUrl({
    provider,
    status: statusFilter,
  });
  const hasFilters = Boolean(provider || statusFilter !== "all");
  const emptyState = getSubscriptionEmptyState(records.length, filteredItems.length);

  function clearFilters() {
    setProvider("");
    setStatusFilter("all");
  }

  const active = items.filter(item => item.status === "active" && !item.expired);
  const activeCount = provider ? active.length : allActiveCount;
  const activeMonthlyTotalCents = provider ? active.reduce((sum, item) => sum + item.monthlyEquivalentCents, 0) : allActiveMonthlyTotalCents;
  const dueSoonCount = provider ? items.filter(item => item.dueSoon).length : allDueSoonCount;
  const cancelledCount = items.filter(item => item.status === "cancelled").length;

  return (
    <div className="space-y-6">
      {/* Header */}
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
            <span>导出 CSV（{filteredItems.length} 条）</span>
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

      {/* Top Summary Banner */}
      <div className="grid grid-cols-3 gap-5">
        <div className="bg-gradient-to-br from-indigo-600 to-indigo-700 text-white rounded-xl p-5 shadow-sm">
          <div className="text-xs font-medium text-indigo-100">
            在用订阅每月合计（折算）
          </div>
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
            已取消 {cancelledCount} 项 · 全部共 {items.length} 项
          </div>
        </div>

        <div
          className={`rounded-xl p-5 border shadow-2xs ${
            dueSoonCount > 0
              ? "bg-amber-50 border-amber-200"
              : "bg-white border-slate-200"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium">
            <span className={dueSoonCount > 0 ? "text-amber-800" : "text-slate-500"}>
              7 天内订阅提醒
            </span>
            <AlertTriangle
              className={`w-4 h-4 ${
                dueSoonCount > 0 ? "text-amber-600" : "text-slate-400"
              }`}
            />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${
              dueSoonCount > 0 ? "text-amber-900" : "text-slate-900"
            }`}
          >
            {dueSoonCount} 项
          </div>
          <div
            className={`mt-2 text-xs ${
              dueSoonCount > 0 ? "text-amber-700" : "text-slate-500"
            }`}
          >
            {dueSoonCount > 0
              ? "下方列表已标出扣费、试用结束和到期提醒"
              : "未来 7 天暂无订阅提醒"}
          </div>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        <ProviderFilter values={providers} value={provider} onChange={setProvider} />
        {(
          [
            { key: "all", label: `全部 (${items.length})` },
            { key: "active", label: `在用 (${activeCount})` },
            { key: "dueSoon", label: `7 天内订阅提醒 (${dueSoonCount})` },
            { key: "cancelled", label: `已取消 (${cancelledCount})` },
          ] as Array<{ key: StatusFilter; label: string }>
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors border ${
              statusFilter === tab.key
                ? "bg-indigo-600 text-white border-indigo-600"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50/90 border-b border-slate-200 text-xs font-semibold text-slate-500">
            <tr>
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
            {emptyState !== "none" ? (
              <tr>
                <td colSpan={7} className="px-5 py-14 text-center">
                  {emptyState === "no_subscriptions" ? (
                    <div className="flex flex-col items-center gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-slate-700">还没有订阅记录</p>
                        <p className="text-xs text-slate-400">
                          添加会员、云服务或周期扣费项目，自动汇总月均花费与 7 天提醒
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={openAddModal}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs"
                        >
                          <Plus className="w-4 h-4" />
                          <span>新增订阅</span>
                        </button>
                        {hasFilters && (
                          <button
                            type="button"
                            onClick={clearFilters}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>清除筛选</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-slate-700">
                          没有符合当前筛选条件的订阅记录
                        </p>
                        <p className="text-xs text-slate-400">
                          尝试调整服务商或状态筛选条件，或清除筛选查看全部订阅
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={clearFilters}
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
              filteredItems.map((item) => {
                const isCancelled = item.status === "cancelled";
                return (
                  <Fragment key={item.id}>
                  <tr
                    className={`transition-colors ${
                      item.dueSoon
                        ? "bg-amber-50/85 hover:bg-amber-100/60 border-l-4 border-l-amber-500"
                        : isCancelled
                          ? "bg-slate-50/40 text-slate-400 hover:bg-slate-50"
                          : "hover:bg-slate-50/70"
                    }`}
                  >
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
                      <button type="button" aria-expanded={expanded === item.id}
                        className="text-xs text-indigo-600 mt-1 hover:underline"
                        onClick={() => setExpanded(expanded === item.id ? null : item.id)}>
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
                      {item.currency !== "CNY" && <div className="text-xs text-slate-500">{item.currency} {formatOriginalAmount(item.originalAmountCents, item.currency)}</div>}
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
                          {item.reminderKind === "trial" ? `试用至 ${item.trialEndDate}` : item.nextBillingDate}
                        </span>
                        {item.dueSoon && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500 text-white">
                            {item.reminderKind === "trial" ? "试用即将结束" : item.reminderKind === "expiry" ? "到期不续" : item.daysUntilNextBilling === 0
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
                          onClick={() => toggleStatus(item)}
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
                  {expanded === item.id && <tr><td colSpan={7} className="bg-slate-50 px-5 py-3 text-xs text-slate-700">
                    <ChargeHistory id={item.id} />
                  </td></tr>}
                  </Fragment>
                );
              })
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
          aria-labelledby="sub-modal-title"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[94dvh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 id="sub-modal-title" className="text-lg font-semibold text-slate-900">
                {editingId === null ? "新增订阅" : "编辑订阅"}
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
                <label htmlFor="sub-name" className="block text-xs font-medium text-slate-700 mb-1">
                  订阅名称 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="sub-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="例如：iCloud+、Spotify、京东 PLUS..."
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <PaymentFields form={form} suggestions={providers} update={fields => setForm(f => ({ ...f, ...fields }))} />

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-amount" className="block text-xs font-medium text-slate-700 mb-1">
                    实付人民币金额（元） <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="sub-amount"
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
                  <label htmlFor="sub-cycle" className="block text-xs font-medium text-slate-700 mb-1">
                    扣费周期 <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="sub-cycle"
                    value={form.billingCycle}
                    onChange={(e) =>
                      updateCycleOrStart(form.startDate, e.target.value as BillingCycle)
                    }
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="weekly">周付</option>
                    <option value="quarterly">季付</option>
                    <option value="monthly">月付（每月）</option>
                    <option value="yearly">年付（每年）</option>
                    <option value="custom">每 N 个月</option>
                  </select>
                  {form.billingCycle === "custom" && <label className="mt-2 block text-xs">间隔月数
                    <input className="ml-2 w-24 rounded border p-1" type="number" min={1} max={1200} required
                      value={form.intervalMonths || ""} onChange={e => {
                        const n = Number(e.target.value);
                        if (Number.isInteger(n) && n >= 0 && n <= 1200) updateCycleOrStart(form.startDate, "custom", n);
                      }} />
                  </label>}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs font-medium text-slate-700">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.autoRenew}
                    onChange={e => setForm(f => ({ ...f, autoRenew: e.target.checked }))} />
                  自动续费{!form.autoRenew && "（到期不续）"}
                </label>
                <label>试用截止日
                  <input type="date" min={form.startDate} value={form.trialEndDate}
                    className="w-full h-10 mt-1 px-3 text-sm border border-slate-300 rounded-lg"
                    onChange={e => setForm(f => ({ ...f, trialEndDate: e.target.value }))} />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-start-date" className="block text-xs font-medium text-slate-700 mb-1">
                    开始日期 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="sub-start-date"
                    type="date"
                    required
                    value={form.startDate}
                    onChange={(e) => updateCycleOrStart(e.target.value, form.billingCycle)}
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="sub-next-date" className="block text-xs font-medium text-slate-700">
                      {form.autoRenew ? "下次扣费日" : "到期日"}
                    </label>
                    <button
                      type="button"
                      onClick={recalcNextBillingDate}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>自动推算</span>
                    </button>
                  </div>
                  <input
                    id="sub-next-date"
                    type="date"
                    required
                    value={form.nextBillingDate}
                    onChange={(e) => {
                      setDateEdited(true);
                      setManualNextDate(true);
                      setForm((f) => ({ ...f, nextBillingDate: e.target.value }));
                    }}
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-category" className="block text-xs font-medium text-slate-700 mb-1">
                    分类 <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="sub-category"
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
                  <label htmlFor="sub-status" className="block text-xs font-medium text-slate-700 mb-1">
                    状态
                  </label>
                  <select
                    id="sub-status"
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        status: e.target.value as SubscriptionStatus,
                      }))
                    }
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="active">在用</option>
                    <option value="cancelled">已取消</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="sub-note" className="block text-xs font-medium text-slate-700 mb-1">
                  备注
                </label>
                <textarea
                  id="sub-note"
                  rows={2}
                  value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="可选，记录扣费方式（如支付宝免密）或账号信息"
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
