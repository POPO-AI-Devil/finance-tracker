"use client";

import { useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { RefreshCw, X } from "lucide-react";
import type { BillingCycle, SubscriptionStatus } from "@/lib/finance";
import type { CategoryWithUsage } from "@/lib/queries";
import { PaymentFields, type PaymentForm } from "./PaymentFields";
import { useDialogAccessibility } from "./useDialogAccessibility";

export interface SubscriptionFormState extends PaymentForm {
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

export function SubscriptionFormModal({
  open,
  editingId,
  form,
  setForm,
  categories,
  providers,
  formError,
  submitting,
  nameInputRef,
  errorRef,
  onCycleOrStartChange,
  onRecalcNextBillingDate,
  onManualNextDateChange,
  onClose,
  onSubmit,
}: {
  open: boolean;
  editingId: number | null;
  form: SubscriptionFormState;
  setForm: Dispatch<SetStateAction<SubscriptionFormState>>;
  categories: CategoryWithUsage[];
  providers: string[];
  formError: string | null;
  submitting: boolean;
  nameInputRef: RefObject<HTMLInputElement | null>;
  errorRef: RefObject<HTMLDivElement | null>;
  onCycleOrStartChange: (
    nextStartDate: string,
    nextCycle: BillingCycle,
    intervalMonths?: number,
  ) => void;
  onRecalcNextBillingDate: () => void;
  onManualNextDateChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogAccessibility(open, {
    dialogRef,
    initialFocusRef: nameInputRef,
    onClose,
    disabled: submitting,
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sub-modal-title"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[94dvh] overflow-y-auto"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 id="sub-modal-title" className="text-lg font-semibold text-slate-900">
            {editingId === null ? "新增订阅" : "编辑订阅"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭弹窗"
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="p-6 space-y-4">
          {formError && (
            <div
              ref={errorRef}
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
            >
              {formError}
            </div>
          )}

          <div>
            <label htmlFor="sub-name" className="block text-xs font-medium text-slate-700 mb-1">
              订阅名称 <span className="text-rose-500">*</span>
            </label>
            <input
              ref={nameInputRef}
              id="sub-name"
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="例如：iCloud+、Spotify、京东 PLUS..."
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <PaymentFields
            form={form}
            suggestions={providers}
            update={(fields) => setForm((f) => ({ ...f, ...fields }))}
          />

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
                  onCycleOrStartChange(form.startDate, e.target.value as BillingCycle)
                }
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="weekly">周付</option>
                <option value="quarterly">季付</option>
                <option value="monthly">月付（每月）</option>
                <option value="yearly">年付（每年）</option>
                <option value="custom">每 N 个月</option>
              </select>
              {form.billingCycle === "custom" && (
                <label className="mt-2 block text-xs">
                  间隔月数
                  <input
                    className="ml-2 w-24 rounded border p-1"
                    type="number"
                    min={1}
                    max={1200}
                    required
                    value={form.intervalMonths || ""}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isInteger(n) && n >= 0 && n <= 1200) {
                        onCycleOrStartChange(form.startDate, "custom", n);
                      }
                    }}
                  />
                </label>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 text-xs font-medium text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.autoRenew}
                onChange={(e) => setForm((f) => ({ ...f, autoRenew: e.target.checked }))}
              />
              自动续费{!form.autoRenew && "（到期不续）"}
            </label>
            <label>
              试用截止日
              <input
                type="date"
                min={form.startDate}
                value={form.trialEndDate}
                className="w-full h-10 mt-1 px-3 text-sm border border-slate-300 rounded-lg"
                onChange={(e) => setForm((f) => ({ ...f, trialEndDate: e.target.value }))}
              />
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
                onChange={(e) => onCycleOrStartChange(e.target.value, form.billingCycle)}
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
                  onClick={onRecalcNextBillingDate}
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
                onChange={(e) => onManualNextDateChange(e.target.value)}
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
                onChange={(e) => setForm((f) => ({ ...f, categoryId: Number(e.target.value) }))}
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
                  setForm((f) => ({ ...f, status: e.target.value as SubscriptionStatus }))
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
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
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
  );
}
