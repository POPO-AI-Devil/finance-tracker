"use client";

import { Pencil, Power, Trash2 } from "lucide-react";
import {
  cycleLabel,
  formatCentsToYuan,
  formatOriginalAmount,
  subscriptionStatusLabel,
} from "@/lib/finance";
import type { SubscriptionItem } from "@/lib/queries";
import { CategoryBadge } from "./CategoryBadge";
import { ChargeHistory } from "./ChargeHistory";
import { FloatingDrawer } from "./ui/FloatingDrawer";

export function getSubscriptionReminderBadge(item: Pick<
  SubscriptionItem,
  "dueSoon" | "reminderKind" | "daysUntilNextBilling" | "inTrial" | "trialEndDate"
>): { text: string; tone: "warning" | "neutral" } | null {
  if (item.dueSoon) {
    if (item.reminderKind === "trial") {
      return { text: "试用即将结束", tone: "warning" };
    }
    if (item.reminderKind === "expiry") {
      return { text: "到期不续", tone: "warning" };
    }
    return {
      text: item.daysUntilNextBilling === 0 ? "今日扣费" : `${item.daysUntilNextBilling}天后扣费`,
      tone: "warning",
    };
  }
  if (item.inTrial && item.trialEndDate) {
    return { text: `试用至 ${item.trialEndDate.slice(5)}`, tone: "neutral" };
  }
  return null;
}

export function getSubscriptionStatusPillClass(
  item: Pick<SubscriptionItem, "status" | "expired" | "inTrial">,
): string {
  if (item.status === "cancelled") {
    return "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)]";
  }
  if (item.expired) {
    return "bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)]";
  }
  if (item.inTrial) {
    return "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)]";
  }
  return "bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)]";
}

export interface SubscriptionDetailDrawerProps {
  subscription: SubscriptionItem | null;
  onClose: () => void;
  onEdit: (item: SubscriptionItem) => void;
  onToggleStatus: (item: SubscriptionItem) => void;
  onDelete: (item: SubscriptionItem) => void;
  onChargeChanged: () => void;
  togglingStatus?: boolean;
  closeDisabled?: boolean;
  portal?: boolean;
}

export function SubscriptionDetailDrawer({
  subscription,
  onClose,
  onEdit,
  onToggleStatus,
  onDelete,
  onChargeChanged,
  togglingStatus = false,
  closeDisabled = false,
  portal = true,
}: SubscriptionDetailDrawerProps) {
  if (!subscription) {
    return (
      <FloatingDrawer
        open={false}
        onClose={onClose}
        title="订阅详情"
        width={460}
        portal={portal}
      />
    );
  }

  const reminderBadge = getSubscriptionReminderBadge(subscription);
  const subtitle =
    [subscription.provider, subscription.paymentMethod].filter(Boolean).join(" · ") ||
    "未填写服务商与支付方式";
  const nextDateText =
    subscription.reminderKind === "trial" && subscription.trialEndDate
      ? `试用至 ${subscription.trialEndDate}`
      : subscription.nextBillingDate;

  return (
    <FloatingDrawer
      open
      onClose={onClose}
      title={subscription.name}
      subtitle={subtitle}
      width={460}
      closeDisabled={closeDisabled}
      closeLabel="关闭订阅详情抽屉"
      ariaLabelledBy="sub-detail-drawer-title"
      portal={portal}
      footer={
        <div className="w-full flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onDelete(subscription)}
            disabled={closeDisabled || togglingStatus}
            className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] text-[13px] font-semibold text-[var(--lp-danger-fg)] bg-[var(--lp-danger-bg)] hover:bg-[#fbe4e4] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>删除</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleStatus(subscription)}
              disabled={closeDisabled || togglingStatus}
              className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-primary)] bg-[var(--lp-surface)] hover:bg-[var(--lp-surface-hover)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              <Power className="w-3.5 h-3.5 text-[var(--lp-ink-secondary)]" aria-hidden="true" />
              <span>{subscription.status === "active" ? "停用" : "恢复"}</span>
            </button>

            <button
              type="button"
              onClick={() => onEdit(subscription)}
              disabled={closeDisabled}
              className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-[var(--lp-radius-sm)] text-[13px] font-medium text-[var(--lp-ink-on-accent)] bg-[var(--lp-accent)] hover:bg-[var(--lp-accent-hover)] transition-colors duration-150 disabled:opacity-50 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              <span>编辑订阅</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Top Cool-Gray Summary Block */}
        <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-surface)] px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-[var(--lp-ink-muted)]">
              每期扣款金额（{cycleLabel(subscription.billingCycle, subscription.intervalMonths)}）
            </div>
            <div className="mt-0.5 text-[24px] font-semibold leading-[30px] tracking-[-0.02em] text-[var(--lp-ink-primary)] lp-tabular">
              {formatCentsToYuan(subscription.amountCents)}
            </div>
            {subscription.currency !== "CNY" && (
              <div className="mt-0.5 text-xs text-[var(--lp-ink-muted)] lp-tabular">
                原币 {subscription.currency}{" "}
                {formatOriginalAmount(subscription.originalAmountCents, subscription.currency)}
              </div>
            )}
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <span
              className={`inline-flex items-center h-[22px] px-2.5 rounded-full text-xs font-medium whitespace-nowrap ${getSubscriptionStatusPillClass(subscription)}`}
            >
              {subscription.inTrial && subscription.status === "active"
                ? "试用中"
                : subscriptionStatusLabel(subscription)}
            </span>
            {reminderBadge && (
              <span
                className={`inline-flex items-center h-[22px] px-2.5 rounded-full text-xs font-semibold whitespace-nowrap ${
                  reminderBadge.tone === "warning"
                    ? "bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)]"
                    : "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)]"
                }`}
              >
                {reminderBadge.text}
              </span>
            )}
          </div>
        </div>

        {/* 2x2 Metadata Grid */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <div className="min-w-0">
            <div className="text-xs text-[var(--lp-ink-muted)] mb-1">消费分类</div>
            <div className="min-w-0">
              <CategoryBadge
                name={subscription.categoryName}
                color={subscription.categoryColor}
              />
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-xs text-[var(--lp-ink-muted)] mb-1">下次扣费 / 提醒</div>
            <div className="text-[13px] font-medium text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
              {nextDateText}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-xs text-[var(--lp-ink-muted)] mb-1">续费规则 / 试用期</div>
            <div className="text-[13px] font-medium text-[var(--lp-ink-primary)]">
              {subscription.autoRenew ? "自动续费" : "到期不续"}
              {subscription.trialEndDate ? ` · 试用至 ${subscription.trialEndDate}` : ""}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-xs text-[var(--lp-ink-muted)] mb-1">折合月均</div>
            <div className="text-[13px] font-medium text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
              {formatCentsToYuan(subscription.monthlyEquivalentCents)} / 月
            </div>
            <div className="text-xs text-[var(--lp-ink-muted)] lp-tabular mt-0.5 whitespace-nowrap">
              起于 {subscription.startDate}
            </div>
          </div>
        </div>

        {subscription.note && (
          <div className="pt-2 border-t border-[var(--lp-hairline)]">
            <div className="text-xs text-[var(--lp-ink-muted)] mb-1">备注</div>
            <p className="text-[13px] text-[var(--lp-ink-secondary)] leading-relaxed m-0 break-words">
              {subscription.note}
            </p>
          </div>
        )}

        {/* Inline Charge History Reconciliation */}
        <div className="pt-3 border-t border-[var(--lp-hairline)]">
          <div className="text-[13.5px] font-semibold text-[var(--lp-ink-primary)] mb-2">
            扣款历史与逐笔核销
          </div>
          <ChargeHistory
            key={subscription.id}
            id={subscription.id}
            onChanged={onChargeChanged}
          />
        </div>
      </div>
    </FloatingDrawer>
  );
}
