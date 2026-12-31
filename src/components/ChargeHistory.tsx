"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, RefreshCw } from "lucide-react";
import type { Charge } from "@/db/schema";
import {
  formatCentsForInput,
  formatCentsToYuan,
  formatOriginalAmount,
  isWholeUnitCurrency,
} from "@/lib/finance";
import { CURRENCIES } from "@/lib/validation";

const STATUS_LABELS: Record<string, string> = {
  pending: "待确认",
  paid: "已付",
  skipped: "跳过",
};

function chargeStatusBadgeClass(status: string): string {
  switch (status) {
    case "paid":
      return "bg-[var(--lp-positive-bg)] text-[var(--lp-positive-fg)]";
    case "pending":
      return "bg-[var(--lp-warning-bg)] text-[var(--lp-warning-fg)]";
    default:
      return "bg-[var(--lp-neutral-bg)] text-[var(--lp-neutral-fg)]";
  }
}

const controlClass =
  "h-7 px-2 text-xs rounded-[var(--lp-radius-xs)] bg-[var(--lp-surface)] border border-transparent text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface-hover)] focus:bg-[var(--lp-canvas)] focus:border-[var(--lp-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--lp-accent-ring)] transition-colors duration-150";

function ChargeRowEditor({
  row,
  recentlySaved,
  onSaved,
}: {
  row: Charge;
  recentlySaved: boolean;
  onSaved: (charge: Charge) => void;
}) {
  const [status, setStatus] = useState(row.status);
  const [currency, setCurrency] = useState(row.currency);
  const [originalAmount, setOriginalAmount] = useState(() =>
    formatOriginalAmount(row.originalAmountCents, row.currency),
  );
  const [amountYuan, setAmountYuan] = useState(() => formatCentsForInput(row.amountCents));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const wholeUnit = isWholeUnitCurrency(currency);
  const isPending = row.status === "pending";
  const showSaved = recentlySaved && !dirty && !busy;

  return (
    <form
      className="py-3 border-b border-[var(--lp-hairline)] last:border-b-0 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          const response = await fetch(`/api/subscriptions/${row.subscriptionId}/charges`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: row.id,
              status,
              currency,
              ...(currency !== "CNY" ? { originalAmount } : {}),
              amountYuan,
            }),
          });
          const data = (await response.json()) as Charge & { error?: string };
          if (!response.ok) {
            throw new Error(data.error ?? "保存扣款记录失败");
          }
          setDirty(false);
          onSaved(data);
        } catch (err) {
          setError(err instanceof Error ? err.message : "保存失败");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <time className="text-[13px] font-medium text-[var(--lp-ink-primary)] lp-tabular whitespace-nowrap">
            {row.dueDate}
          </time>
          <span
            className={`inline-flex items-center h-[22px] px-2 rounded-full text-xs font-medium whitespace-nowrap shrink-0 ${chargeStatusBadgeClass(row.status)}`}
          >
            {STATUS_LABELS[row.status] ?? row.status}
          </span>
        </div>

        <div className="text-right lp-tabular shrink-0 whitespace-nowrap">
          <span className="text-[13px] font-semibold text-[var(--lp-ink-primary)]">
            {formatCentsToYuan(row.amountCents)}
          </span>
          {row.currency !== "CNY" && (
            <span className="ml-1.5 text-xs text-[var(--lp-ink-muted)]">
              {row.currency} {formatOriginalAmount(row.originalAmountCents, row.currency)}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 flex-nowrap">
        <select
          aria-label="扣款状态"
          name="status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as Charge["status"]);
            setDirty(true);
          }}
          className={`${controlClass} shrink-0`}
        >
          {Object.entries(STATUS_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>

        <select
          aria-label="扣款币种"
          name="currency"
          value={currency}
          onChange={(e) => {
            setCurrency(e.target.value);
            if (e.target.value === "CNY") {
              setOriginalAmount("");
            }
            setDirty(true);
          }}
          className={`${controlClass} shrink-0`}
        >
          {CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>

        {currency !== "CNY" && (
          <label className="inline-flex items-center gap-1 text-xs text-[var(--lp-ink-secondary)] whitespace-nowrap shrink-0">
            <span>原币</span>
            <input
              required
              name="originalAmount"
              aria-label="扣款原币金额"
              inputMode={wholeUnit ? "numeric" : "decimal"}
              value={originalAmount}
              onChange={(e) => {
                setOriginalAmount(e.target.value);
                setDirty(true);
              }}
              className={`${controlClass} w-[62px] lp-tabular`}
            />
          </label>
        )}

        <label className="inline-flex items-center gap-1 text-xs text-[var(--lp-ink-secondary)] whitespace-nowrap shrink-0">
          <span>实付 ¥</span>
          <input
            required
            name="amountYuan"
            aria-label="扣款实付金额"
            inputMode="decimal"
            value={amountYuan}
            onChange={(e) => {
              setAmountYuan(e.target.value);
              setDirty(true);
            }}
            className={`${controlClass} ${currency !== "CNY" ? "w-[68px]" : "w-[78px]"} lp-tabular`}
          />
        </label>

        <button
          type="submit"
          disabled={busy}
          className={`ml-auto inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--lp-radius-xs)] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50 cursor-pointer ${
            isPending
              ? "bg-[var(--lp-accent-soft)] text-[var(--lp-accent-fg)] hover:bg-[var(--lp-accent-soft-hover)]"
              : "bg-[var(--lp-surface)] text-[var(--lp-ink-primary)] hover:bg-[var(--lp-surface-strong)]"
          }`}
        >
          {showSaved ? (
            <>
              <Check className="w-3 h-3 text-[var(--lp-positive-fg)] shrink-0" aria-hidden="true" />
              <span>已保存</span>
            </>
          ) : (
            <span>{busy ? "保存中…" : "保存"}</span>
          )}
        </button>
      </div>

      {row.note && (
        <div title={row.note} className="text-xs text-[var(--lp-ink-muted)] truncate">
          {row.note}
        </div>
      )}
      {error && (
        <div role="alert" className="text-xs font-medium text-[var(--lp-danger-fg)]">
          {error}
        </div>
      )}
    </form>
  );
}

export function ChargeHistory({
  id,
  onChanged,
}: {
  id: number;
  onChanged?: () => void;
}) {
  const [rows, setRows] = useState<Charge[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [lastSavedId, setLastSavedId] = useState<number | null>(null);
  const router = useRouter();

  const handleRetry = useCallback(() => {
    setFailed(false);
    setRows(null);
    setLastSavedId(null);
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/subscriptions/${id}/charges`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((response) => {
        if (!response.ok) throw new Error("failed");
        return response.json() as Promise<Charge[]>;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setRows(data);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      });
    return () => controller.abort();
  }, [id, reloadTick]);

  if (failed) {
    return (
      <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-danger-bg)] text-[var(--lp-danger-fg)] px-3.5 py-3 text-xs flex items-center justify-between gap-2">
        <span>加载扣款历史失败</span>
        <button
          type="button"
          onClick={handleRetry}
          className="inline-flex items-center gap-1 font-semibold hover:underline cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" aria-hidden="true" />
          <span>重试</span>
        </button>
      </div>
    );
  }

  if (!rows) {
    return (
      <div className="py-6 text-center text-xs text-[var(--lp-ink-muted)]">
        正在加载扣款历史…
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-[var(--lp-radius-md)] bg-[var(--lp-surface)] px-3.5 py-5 text-center text-xs text-[var(--lp-ink-muted)]">
        暂无扣款记录
      </div>
    );
  }

  const pendingCount = rows.filter((r) => r.status === "pending").length;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs text-[var(--lp-ink-muted)] lp-tabular pb-1">
        <span>共 {rows.length} 期扣款记录</span>
        {pendingCount > 0 ? (
          <span className="text-[var(--lp-warning-fg)] font-semibold">
            {pendingCount} 期等待核销
          </span>
        ) : (
          <span className="text-[var(--lp-positive-fg)] font-medium">全部已核销</span>
        )}
      </div>

      <div>
        {rows.map((row) => (
          <ChargeRowEditor
            key={`${row.id}-${row.updatedAt}`}
            row={row}
            recentlySaved={lastSavedId === row.id}
            onSaved={(charge) => {
              setLastSavedId(charge.id);
              setRows((prev) =>
                prev ? prev.map((item) => (item.id === charge.id ? charge : item)) : prev,
              );
              onChanged?.();
              router.refresh();
            }}
          />
        ))}
      </div>
    </div>
  );
}
