"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { Copy, Trash2 } from "lucide-react";
import { COMMON_CHANNELS } from "@/db/presets";
import { isWholeUnitCurrency } from "@/lib/finance";
import type { PurchaseEntryFormState } from "@/lib/quick-entry";
import type { CategoryWithUsage } from "@/lib/queries";
import { CURRENCIES } from "@/lib/validation";
import { FloatingDrawer } from "./ui/FloatingDrawer";

const PRESET_PROVIDERS = [
  "OpenAI",
  "Anthropic",
  "Google",
  "Microsoft",
  "Apple",
  "阿里云",
  "腾讯云",
  "AWS",
  "Cloudflare",
  "GitHub",
];

const PRESET_METHODS = [
  "支付宝",
  "微信",
  "信用卡",
  "借记卡",
  "PayPal",
  "Apple Pay",
  "其他",
];

const inputClass =
  "w-full h-9 px-3 text-[13.5px] rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] border border-transparent text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] hover:bg-[var(--lp-surface-hover)] focus:bg-[var(--lp-canvas)] focus:border-[var(--lp-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--lp-accent-ring)] transition-colors duration-150";

const labelClass = "block text-xs font-medium text-[var(--lp-ink-secondary)] mb-1";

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
  closeDisabled = false,
  nameInputRef,
  errorRef,
  onCopyLastPurchase,
  onDelete,
  onClose,
  onSubmit,
  portal = true,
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
  closeDisabled?: boolean;
  nameInputRef: RefObject<HTMLInputElement | null>;
  errorRef: RefObject<HTMLDivElement | null>;
  onCopyLastPurchase: () => void;
  onDelete?: () => void;
  onClose: () => void;
  onSubmit: (saveAndContinue: boolean) => void;
  portal?: boolean;
}) {
  const wholeUnit = isWholeUnitCurrency(form.currency);
  const providerSuggestions = Array.from(new Set([...providers, ...PRESET_PROVIDERS]));
  const isEditing = editingId !== null;
  const effectiveCloseDisabled = submitting || closeDisabled;

  return (
    <FloatingDrawer
      open={open}
      onClose={onClose}
      title={isEditing ? "编辑购物记录" : "记一笔购物"}
      subtitle={
        isEditing
          ? "修改记录详情或删除该笔消费"
          : "整数分精确入库 · 支持多币种原币与连续录入"
      }
      width={440}
      initialFocusRef={nameInputRef}
      closeDisabled={effectiveCloseDisabled}
      closeLabel="关闭购物录入抽屉"
      ariaLabelledBy="purchase-modal-title"
      portal={portal}
      headerExtra={
        !isEditing ? (
          <button
            type="button"
            onClick={onCopyLastPurchase}
            disabled={!hasLatestPurchase || submitting}
            title={
              hasLatestPurchase
                ? "带出上一笔的分类、渠道、服务商、币种、支付方式（日期默认今天）"
                : "暂无上一笔记录"
            }
            className="inline-flex items-center gap-1 h-[26px] px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-semibold text-[var(--lp-accent)] bg-[var(--lp-accent-soft)] hover:bg-[#dfe8fd] transition-colors duration-150 disabled:opacity-40 cursor-pointer"
          >
            <Copy className="w-3 h-3" aria-hidden="true" />
            <span>复制上一笔</span>
          </button>
        ) : undefined
      }
      footer={
        <div className="w-full flex items-center justify-between gap-2">
          {isEditing && onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              disabled={effectiveCloseDisabled}
              className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] text-[13px] font-semibold text-[var(--lp-danger-fg)] bg-[var(--lp-danger-bg)] hover:bg-[#fbe4e4] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>删除</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={effectiveCloseDisabled}
              className="h-[34px] px-3.5 text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] rounded-[var(--lp-radius-sm)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              取消
            </button>

            {!isEditing && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => onSubmit(true)}
                className="h-[34px] px-3.5 text-[13px] font-semibold text-[var(--lp-accent)] bg-[var(--lp-accent-soft)] hover:bg-[#dfe8fd] rounded-[var(--lp-radius-sm)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "保存中..." : "保存并继续"}
              </button>
            )}

            <button
              type="submit"
              form="purchase-drawer-form"
              disabled={submitting}
              className="h-[34px] px-4 text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] rounded-[var(--lp-radius-sm)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? "保存中..." : isEditing ? "保存修改" : "确认添加"}
            </button>
          </div>
        </div>
      }
    >
      <form
        id="purchase-drawer-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(false);
        }}
        className="space-y-4"
      >
        {formError && (
          <div
            ref={errorRef}
            role="alert"
            className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3.5 py-2.5 text-xs font-medium"
          >
            {formError}
          </div>
        )}

        {formNotice && (
          <div
            role="status"
            className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)] px-3.5 py-2.5 text-xs font-medium"
          >
            {formNotice}
          </div>
        )}

        <div>
          <label htmlFor="purchase-name" className={labelClass}>
            商品名称 <span className="text-[var(--lp-danger-fg)]">*</span>
          </label>
          <input
            ref={nameInputRef}
            id="purchase-name"
            type="text"
            required
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="例如：精品咖啡豆、机械键盘..."
            className={inputClass}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="purchase-amount" className={labelClass}>
              实付人民币金额（元） <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <input
              id="purchase-amount"
              type="text"
              inputMode="decimal"
              required
              value={form.amountYuan}
              onChange={(e) => setForm((f) => ({ ...f, amountYuan: e.target.value }))}
              placeholder="0.00"
              className={`${inputClass} lp-tabular`}
            />
          </div>

          <div>
            <label htmlFor="purchase-date" className={labelClass}>
              消费日期 <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <input
              id="purchase-date"
              type="date"
              required
              value={form.purchaseDate}
              onChange={(e) => setForm((f) => ({ ...f, purchaseDate: e.target.value }))}
              className={`${inputClass} lp-tabular`}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="purchase-category" className={labelClass}>
              消费分类 <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <select
              id="purchase-category"
              value={form.categoryId}
              onChange={(e) => setForm((f) => ({ ...f, categoryId: Number(e.target.value) }))}
              className={inputClass}
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="purchase-currency" className={labelClass}>
              币种
            </label>
            <select
              id="purchase-currency"
              value={form.currency}
              onChange={(e) =>
                setForm((f) => ({ ...f, currency: e.target.value, originalAmount: "" }))
              }
              className={inputClass}
            >
              {CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        </div>

        {form.currency !== "CNY" && (
          <div>
            <label htmlFor="purchase-original-amount" className={labelClass}>
              原币金额（{form.currency}） <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <input
              id="purchase-original-amount"
              type="text"
              required
              inputMode={wholeUnit ? "numeric" : "decimal"}
              value={form.originalAmount}
              onChange={(e) => setForm((f) => ({ ...f, originalAmount: e.target.value }))}
              placeholder={wholeUnit ? "整数金额" : "0.00"}
              className={`${inputClass} lp-tabular`}
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="purchase-provider" className={labelClass}>
              服务商 / 厂家
            </label>
            <input
              id="purchase-provider"
              list="purchase-providers"
              maxLength={60}
              value={form.provider}
              onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))}
              placeholder="选择或输入名称"
              className={inputClass}
            />
            <datalist id="purchase-providers">
              {providerSuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          <div>
            <label htmlFor="purchase-payment-method" className={labelClass}>
              支付方式
            </label>
            <input
              id="purchase-payment-method"
              list="purchase-methods"
              maxLength={60}
              value={form.paymentMethod}
              onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))}
              placeholder="选择或输入方式"
              className={inputClass}
            />
            <datalist id="purchase-methods">
              {PRESET_METHODS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
        </div>

        <div>
          <label htmlFor="purchase-channel" className={labelClass}>
            购买渠道
          </label>
          <input
            id="purchase-channel"
            type="text"
            value={form.channel}
            onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))}
            placeholder="淘宝 / 京东 / 线下..."
            className={inputClass}
          />
          <div className="flex flex-wrap gap-1.5 mt-2">
            {COMMON_CHANNELS.map((ch) => {
              const active = form.channel === ch;
              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, channel: ch }))}
                  className={`h-[26px] px-2.5 rounded-full text-xs font-medium transition-colors duration-150 cursor-pointer ${
                    active
                      ? "bg-[var(--lp-accent-soft)] text-[var(--lp-accent)] font-semibold"
                      : "bg-[var(--lp-surface)] text-[var(--lp-ink-secondary)] hover:bg-[var(--lp-surface-hover)] hover:text-[var(--lp-ink-primary)]"
                  }`}
                >
                  {ch}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="purchase-note" className={labelClass}>
            备注
          </label>
          <textarea
            id="purchase-note"
            rows={2}
            value={form.note}
            onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
            placeholder="可选，记录购买型号、规格或优惠信息"
            className="w-full px-3 py-2 text-[13.5px] rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] border border-transparent text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] hover:bg-[var(--lp-surface-hover)] focus:bg-[var(--lp-canvas)] focus:border-[var(--lp-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--lp-accent-ring)] transition-colors duration-150 resize-y"
          />
        </div>
      </form>
    </FloatingDrawer>
  );
}
