import { between } from "drizzle-orm";
import { CalendarClient, type CalendarEventItem } from "@/components/CalendarClient";
import { getDb } from "@/db";
import { syncCharges } from "@/db/charges";
import { categories, charges, subscriptions } from "@/db/schema";
import {
  calculateMonthlyEquivalentCents,
  formatDateParts,
  getDaysInMonth,
  getTodayDateString,
  isValidYearMonth,
  monthlyCharges,
  shiftYearMonth,
} from "@/lib/finance";

export const dynamic = "force-dynamic";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const requested = (await searchParams).month;
  const today = getTodayDateString();
  const month =
    typeof requested === "string" && isValidYearMonth(requested)
      ? requested
      : today.slice(0, 7);
  const [year, monthNumber] = month.split("-").map(Number);
  const daysInMonth = getDaysInMonth(year, monthNumber);
  const firstDate = formatDateParts(year, monthNumber, 1);
  const lastDate = formatDateParts(year, monthNumber, daysInMonth);
  const offset = (new Date(firstDate + "T00:00:00Z").getUTCDay() + 6) % 7;

  const db = getDb();
  syncCharges(db, today);

  const [records, allSubs, allCategories] = [
    db.select().from(charges).where(between(charges.dueDate, firstDate, lastDate)).all(),
    db.select().from(subscriptions).all(),
    db.select().from(categories).all(),
  ];

  const categoryById = new Map(allCategories.map((c) => [c.id, c]));
  const recordByKey = new Map(records.map((r) => [`${r.subscriptionId}/${r.dueDate}`, r]));

  const { events, totals, total } = monthlyCharges(allSubs, records, month, today);

  const serializedEvents: CalendarEventItem[] = events.map(({ sub, dueDate, status, amountCents }) => {
    const rec = recordByKey.get(`${sub.id}/${dueDate}`);
    const cat = categoryById.get(sub.categoryId);
    return {
      key: `${sub.id}/${dueDate}`,
      chargeId: rec?.id ?? null,
      subscriptionId: sub.id,
      subName: sub.name,
      provider: sub.provider,
      paymentMethod: sub.paymentMethod,
      categoryName: cat?.name ?? "未分类",
      categoryColor: cat?.color ?? "#64748b",
      billingCycle: sub.billingCycle,
      intervalMonths: sub.intervalMonths,
      autoRenew: sub.autoRenew,
      subStatus: sub.status,
      nextBillingDate: sub.nextBillingDate,
      monthlyEquivalentCents: calculateMonthlyEquivalentCents(
        sub.amountCents,
        sub.billingCycle,
        sub.intervalMonths,
      ),
      dueDate,
      status,
      amountCents,
      currency: rec?.currency ?? sub.currency,
      originalAmountCents: rec?.originalAmountCents ?? sub.originalAmountCents,
      note: rec?.note || sub.note,
    };
  });

  return (
    <CalendarClient
      month={month}
      year={year}
      monthNumber={monthNumber}
      daysInMonth={daysInMonth}
      offset={offset}
      today={today}
      prevMonth={shiftYearMonth(month, -1)}
      nextMonth={shiftYearMonth(month, 1)}
      events={serializedEvents}
      totals={totals}
      total={total}
    />
  );
}
