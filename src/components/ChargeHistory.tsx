"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Charge } from "@/db/schema";
import { formatCentsForInput, formatOriginalAmount } from "@/lib/finance";
import { CURRENCIES } from "@/lib/validation";

const field = "bg-white border border-slate-200 rounded px-2 py-1.5";
const labels = { pending: "待确认", paid: "已付", skipped: "跳过" };

function ChargeForm({ row, saved }: { row: Charge; saved: (charge: Charge) => void }) {
  const [currency, setCurrency] = useState(row.currency);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-wrap items-center gap-3 py-2" onSubmit={async e => {
      e.preventDefault();
      setBusy(true);
      setError("");
      try {
        const response = await fetch(`/api/subscriptions/${row.subscriptionId}/charges`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: row.id, ...Object.fromEntries(new FormData(e.currentTarget)) }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        saved(data);
      } catch (error) {
        setError(error instanceof Error ? error.message : "保存失败");
      } finally {
        setBusy(false);
      }
    }}>
      <time className="font-medium tabular-nums">{row.dueDate}</time>
      <select aria-label="扣款状态" className={field} name="status" defaultValue={row.status}>
        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <select aria-label="扣款币种" className={field} name="currency" value={currency}
        onChange={e => setCurrency(e.target.value)}>
        {CURRENCIES.map(code => <option key={code}>{code}</option>)}
      </select>
      {currency !== "CNY" && <label>原币 <input required className={field + " w-24"} name="originalAmount"
        defaultValue={formatOriginalAmount(row.originalAmountCents, currency)} /></label>}
      <label>实付 ¥ <input required className={field + " w-24"} name="amountYuan"
        defaultValue={formatCentsForInput(row.amountCents)} /></label>
      <button disabled={busy} className="text-indigo-700 font-medium">{busy ? "保存中…" : "保存"}</button>
      <span className="text-slate-500">{row.note}</span>
      {error && <span role="alert" className="text-rose-700">{error}</span>}
    </form>
  );
}

export function ChargeHistory({ id }: { id: number }) {
  const [rows, setRows] = useState<Charge[]>();
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/subscriptions/${id}/charges`, { signal: controller.signal, cache: "no-store" })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.json();
      }).then(setRows).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id]);
  if (!rows) return failed ? "加载失败，请重新展开" : "加载中…";
  if (!rows.length) return "暂无扣款记录";
  return <div className="max-h-80 overflow-auto divide-y divide-slate-200">
    {rows.map(row => <ChargeForm key={row.id + row.updatedAt} row={row} saved={charge => {
      setRows(prev => prev?.map(item => item.id === charge.id ? charge : item));
      router.refresh();
    }} />)}
  </div>;
}
