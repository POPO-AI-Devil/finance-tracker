import Link from "next/link";
import { between } from "drizzle-orm";
import { getDb } from "@/db";
import { syncCharges } from "@/db/charges";
import { charges, subscriptions } from "@/db/schema";
import {
  formatCentsToYuan, getDaysInMonth, getTodayDateString, isValidYearMonth, monthlyCharges, shiftYearMonth,
} from "@/lib/finance";

export const dynamic = "force-dynamic";

const styles = {
  paid: "bg-emerald-50 text-emerald-800",
  pending: "bg-amber-50 text-amber-800",
  estimated: "bg-indigo-50 text-indigo-800",
};
const labels = { paid: "已付", pending: "待确认", estimated: "预计" };
const states = ["paid", "pending", "estimated"] as const;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const requested = (await searchParams).month;
  const today = getTodayDateString();
  const month = typeof requested === "string" && isValidYearMonth(requested) ? requested : today.slice(0, 7);
  const first = month + "-01";
  const [year, m] = month.split("-").map(Number);
  const days = getDaysInMonth(year, m);
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const db = getDb();
  syncCharges(db, today);
  const records = db.select().from(charges).where(between(charges.dueDate, first, month + "-" + days)).all();
  const { events, totals, total } = monthlyCharges(db.select().from(subscriptions).all(), records, month, today);

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">续费日历</h1>
        <nav className="flex items-center gap-4 text-sm text-indigo-700">
          <Link href={`?month=${shiftYearMonth(month, -1)}`}>上个月</Link>
          <strong className="text-lg text-slate-900">{year} 年 {m} 月</strong>
          <Link href={`?month=${shiftYearMonth(month, 1)}`}>下个月</Link>
          <Link className="rounded-lg bg-white px-3 py-2 border border-slate-200" href="/calendar">本月</Link>
        </nav>
      </div>
      <div className="overflow-auto rounded-xl border border-slate-200 bg-white">
        <div className="grid min-w-[700px] grid-cols-7 gap-px bg-slate-100 text-sm">
          {Array.from("一二三四五六日", day => <div className="py-3 text-center text-slate-600" key={day}>周{day}</div>)}
          {Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, index) => {
            const day = index - offset + 1;
            if (day < 1 || day > days) return <div key={index} className="bg-slate-50" />;
            const date = month + "-" + String(day).padStart(2, "0");
            return <div key={date} className="min-h-28 space-y-1 bg-white p-2">
              <time dateTime={date} className={date === today ? "block w-6 rounded-full bg-indigo-600 text-white text-center" : "block text-slate-600"}>{day}</time>
              {events.filter(event => event.dueDate === date).map(({ sub, status, amountCents }) => {
                const title = `${sub.name} · ${labels[status]} ${formatCentsToYuan(amountCents)}`;
                return <div key={sub.id} title={title} aria-label={title}
                  className={`truncate rounded px-2 py-1 text-xs ${styles[status]}`}>{sub.name}</div>;
              })}
            </div>;
          })}
        </div>
        <footer className="flex flex-wrap items-center gap-3 p-4 text-sm tabular-nums">
          {states.map(state => <span key={state} className={`rounded px-3 py-1 ${styles[state]}`}>
            {labels[state]} {formatCentsToYuan(totals[state])}
          </span>)}
          <strong className="ml-auto">当月合计 {formatCentsToYuan(total)}</strong>
        </footer>
      </div>
    </section>
  );
}
