"use client";

import { useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { Copy, X } from "lucide-react";
import { COMMON_CHANNELS } from "@/db/presets";
import type { PurchaseEntryFormState } from "@/lib/quick-entry";
import type { CategoryWithUsage } from "@/lib/queries";
import { PaymentFields } from "./PaymentFields";
import { useDialogAccessibility } from "./useDialogAccessibility";

export function PurchaseFormModal({
  open,
  editingId,
  form,
  setForm,
  categories,
  providers,
  hasLatestPurchase,
  formError,
  formNotice,
  submitting,
  nameInputRef,
  errorRef,
  onCopyLastPurchase,
  onClose,
  onSubmit,
}: {
  open: boolean;
  editingId: number | null;
  form: PurchaseEntryFormState;
  setForm: Dispatch<SetStateAction<PurchaseEntryFormState>>;
  categories: CategoryWithUsage[];
  providers: string[];
  hasLatestPurchase: boolean;
  formError: string | null;
  formNotice: string | null;
  submitting: boolean;
  nameInputRef: RefObject<HTMLInputElement | null>;
  errorRef: RefObject<HTMLDivElement | null>;
  onCopyLastPurchase: () => void;
  onClose: () => void;
  onSubmit: (saveAndContinue: boolean) => void;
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
      aria-labelledby="purchase-modal-title"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[94dvh] overflow-y-auto"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 id="purchase-modal-title" className="text-lg font-semibold text-slate-900">
              {editingId === null ? "新增购物记录" : "编辑购物记录"}
            </h2>
            {editingId === null && (
              <button
                type="button"
                onClick={onCopyLastPurchase}
                disabled={!hasLatestPurchase || submitting}
                title={hasLatestPurchase ? "带出上一笔的分类、渠道、服务商、币种、支付方式（日期默认今天）" : "暂无上一笔记录"}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-40"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>复制上一笔</span>
              </button>
            )}
          </div>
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

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(false);
          }}
          className="p-6 space-y-4"
        >
          {formError && (
            <div
              ref={errorRef}
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
            >
              {formError}
            </div>
          )}

          {formNotice && (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700"
            >
              {formNotice}
            </div>
          )}

          <div>
            <label htmlFor="purchase-name" className="block text-xs font-medium text-slate-700 mb-1">
              商品名称 <span className="text-rose-500">*</span>
            </label>
            <input
              ref={nameInputRef}
              id="purchase-name"
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="例如：精品咖啡豆、机械键盘..."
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

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              取消
            </button>
            {editingId === null && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => onSubmit(true)}
                className="px-4 py-2 text-sm font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50"
              >
                {submitting ? "保存中..." : "保存并继续"}
              </button>
            )}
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
