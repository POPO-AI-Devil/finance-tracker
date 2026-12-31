"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { RefreshCw } from "lucide-react";
import {
  isWholeUnitCurrency,
  type BillingCycle,
  type SubscriptionStatus,
} from "@/lib/finance";
import type { CategoryWithUsage } from "@/lib/queries";
import { CURRENCIES } from "@/lib/validation";
import type { PaymentForm } from "./PaymentFields";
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
  closeDisabled = false,
  nameInputRef,
  errorRef,
  onCycleOrStartChange,
  onRecalcNextBillingDate,
  onManualNextDateChange,
  onClose,
  onSubmit,
  portal = true,
}: {
  open: boolean;
  editingId: number | null;
  form: SubscriptionFormState;
  setForm: Dispatch<SetStateAction<SubscriptionFormState>>;
  categories: CategoryWithUsage[];
  providers: string[];
  formError: string | null;
  submitting: boolean;
  closeDisabled?: boolean;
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
      title={isEditing ? "编辑订阅" : "新增周期订阅"}
      subtitle={
        isEditing
          ? "更新周期、续费规则或试用截止日"
          : "自动推算下次扣费日与月均折算 · 支持 5 种计费周期"
      }
      width={440}
      initialFocusRef={nameInputRef}
      closeDisabled={effectiveCloseDisabled}
      closeLabel="关闭订阅编辑抽屉"
      ariaLabelledBy="sub-modal-title"
      portal={portal}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={effectiveCloseDisabled}
            className="h-[34px] px-3.5 text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] rounded-[var(--lp-radius-sm)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
          >
            取消
          </button>
          <button
            type="submit"
            form="subscription-drawer-form"
            disabled={submitting}
            className="h-[34px] px-4 text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] rounded-[var(--lp-radius-sm)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? "保存中..." : isEditing ? "保存修改" : "确认添加"}
          </button>
        </>
      }
    >
      <form id="subscription-drawer-form" onSubmit={onSubmit} className="space-y-4">
        {formError && (
          <div
            ref={errorRef}
            role="alert"
            className="rounded-[var(--lp-radius-sm)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3.5 py-2.5 text-xs font-medium"
          >
            {formError}
          </div>
        )}

        <div>
          <label htmlFor="sub-name" className={labelClass}>
            订阅名称 <span className="text-[var(--lp-danger-fg)]">*</span>
          </label>
          <input
            ref={nameInputRef}
            id="sub-name"
            type="text"
            required
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="例如：iCloud+、Spotify、京东 PLUS..."
            className={inputClass}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="sub-amount" className={labelClass}>
              实付人民币金额（元） <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <input
              id="sub-amount"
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
            <label htmlFor="sub-cycle" className={labelClass}>
              扣费周期 <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <select
              id="sub-cycle"
              value={form.billingCycle}
              onChange={(e) =>
                onCycleOrStartChange(form.startDate, e.target.value as BillingCycle)
              }
              className={inputClass}
            >
              <option value="weekly">周付</option>
              <option value="quarterly">季付</option>
              <option value="monthly">月付（每月）</option>
              <option value="yearly">年付（每年）</option>
              <option value="custom">每 N 个月</option>
            </select>
          </div>
        </div>

        {form.billingCycle === "custom" && (
          <div>
            <label htmlFor="sub-interval-months" className={labelClass}>
              自定义间隔月数（1–1200） <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <input
              id="sub-interval-months"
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
              className={`${inputClass} lp-tabular`}
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="sub-currency" className={labelClass}>
              币种
            </label>
            <select
              id="sub-currency"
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

          {form.currency !== "CNY" ? (
            <div>
              <label htmlFor="sub-original-amount" className={labelClass}>
                原币金额（{form.currency}） <span className="text-[var(--lp-danger-fg)]">*</span>
              </label>
              <input
                id="sub-original-amount"
                type="text"
                required
                inputMode={wholeUnit ? "numeric" : "decimal"}
                value={form.originalAmount}
                onChange={(e) => setForm((f) => ({ ...f, originalAmount: e.target.value }))}
                placeholder={wholeUnit ? "整数金额" : "0.00"}
                className={`${inputClass} lp-tabular`}
              />
            </div>
          ) : (
            <div>
              <label htmlFor="sub-category" className={labelClass}>
                消费分类 <span className="text-[var(--lp-danger-fg)]">*</span>
              </label>
              <select
                id="sub-category"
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
          )}
        </div>

        {form.currency !== "CNY" && (
          <div>
            <label htmlFor="sub-category" className={labelClass}>
              消费分类 <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <select
              id="sub-category"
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
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="sub-provider" className={labelClass}>
              服务商 / 厂家
            </label>
            <input
              id="sub-provider"
              list="sub-providers"
              maxLength={60}
              value={form.provider}
              onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))}
              placeholder="选择或输入名称"
              className={inputClass}
            />
            <datalist id="sub-providers">
              {providerSuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          <div>
            <label htmlFor="sub-payment-method" className={labelClass}>
              支付方式
            </label>
            <input
              id="sub-payment-method"
              list="sub-methods"
              maxLength={60}
              value={form.paymentMethod}
              onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))}
              placeholder="选择或输入方式"
              className={inputClass}
            />
            <datalist id="sub-methods">
              {PRESET_METHODS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="sub-start-date" className={labelClass}>
              开始日期 <span className="text-[var(--lp-danger-fg)]">*</span>
            </label>
            <input
              id="sub-start-date"
              type="date"
              required
              value={form.startDate}
              onChange={(e) => onCycleOrStartChange(e.target.value, form.billingCycle)}
              className={`${inputClass} lp-tabular`}
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="sub-next-date" className="text-xs font-medium text-[var(--lp-ink-secondary)]">
                {form.autoRenew ? "下次扣费日" : "到期日"}
              </label>
              <button
                type="button"
                onClick={onRecalcNextBillingDate}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--lp-accent)] hover:underline whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>自动推算</span>
              </button>
            </div>
            <input
              id="sub-next-date"
              type="date"
              required
              value={form.nextBillingDate}
              onChange={(e) => onManualNextDateChange(e.target.value)}
              className={`${inputClass} lp-tabular`}
            />
          </div>
        </div>

        <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-surface)] p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--lp-ink-primary)] cursor-pointer">
              <input
                type="checkbox"
                checked={form.autoRenew}
                onChange={(e) => setForm((f) => ({ ...f, autoRenew: e.target.checked }))}
                className="w-[15px] h-[15px] accent-[var(--lp-accent)] cursor-pointer"
              />
              <span>自动续费</span>
            </label>
            <span className="text-xs text-[var(--lp-ink-muted)]">
              {form.autoRenew ? "到期自动顺延扣费" : "到期不续，仅提醒到期日"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sub-trial-end" className={labelClass}>
                试用截止日（可选）
              </label>
              <input
                id="sub-trial-end"
                type="date"
                min={form.startDate}
                value={form.trialEndDate}
                onChange={(e) => setForm((f) => ({ ...f, trialEndDate: e.target.value }))}
                className="w-full h-8 px-2.5 text-xs rounded-[var(--lp-radius-xs)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] lp-tabular focus:outline-none focus:border-[var(--lp-accent)]"
              />
            </div>

            <div>
              <label htmlFor="sub-status" className={labelClass}>
                状态
              </label>
              <select
                id="sub-status"
                value={form.status}
                onChange={(e) =>
                  setForm((f) => ({ ...f, status: e.target.value as SubscriptionStatus }))
                }
                className="w-full h-8 px-2.5 text-xs rounded-[var(--lp-radius-xs)] bg-[var(--lp-canvas)] border border-[var(--lp-hairline-strong)] text-[var(--lp-ink-primary)] focus:outline-none focus:border-[var(--lp-accent)]"
              >
                <option value="active">在用</option>
                <option value="cancelled">已取消</option>
              </select>
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="sub-note" className={labelClass}>
            备注
          </label>
          <textarea
            id="sub-note"
            rows={2}
            value={form.note}
            onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
            placeholder="可选，记录扣费方式（如支付宝免密）或账号信息"
            className="w-full px-3 py-2 text-[13.5px] rounded-[var(--lp-radius-sm)] bg-[var(--lp-surface)] border border-transparent text-[var(--lp-ink-primary)] placeholder:text-[var(--lp-ink-muted)] hover:bg-[var(--lp-surface-hover)] focus:bg-[var(--lp-canvas)] focus:border-[var(--lp-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--lp-accent-ring)] transition-colors duration-150 resize-y"
          />
        </div>
      </form>
    </FloatingDrawer>
  );
}
