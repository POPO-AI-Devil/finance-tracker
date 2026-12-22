import { formatDateParts, isValidDateString } from "@/lib/finance";

export interface TzDateTimeParts {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  timeZone: string;
}

export function resolveConfiguredTimeZone(
  configuredTz: string | undefined = process.env.TZ,
): string {
  const trimmed = configuredTz?.trim();
  if (trimmed) {
    try {
      new Intl.DateTimeFormat("en-CA", { timeZone: trimmed });
      return trimmed;
    } catch {
      // Fall through to system timezone when TZ is invalid.
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function getDateTimePartsInTz(
  now: Date = new Date(),
  configuredTz: string | undefined = process.env.TZ,
): TzDateTimeParts {
  const timeZone = resolveConfiguredTimeZone(configuredTz);
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const parts = formatter.formatToParts(now);
    const map = new Map<string, string>();
    for (const part of parts) {
      if (part.type !== "literal") {
        map.set(part.type, part.value);
      }
    }
    const year = map.get("year");
    const month = map.get("month");
    const day = map.get("day");
    const rawHour = map.get("hour");
    const minute = map.get("minute");
    if (year && month && day && rawHour && minute) {
      const hour = rawHour === "24" ? "00" : rawHour.padStart(2, "0");
      return {
        date: `${year}-${month}-${day}`,
        time: `${hour}:${minute.padStart(2, "0")}`,
        timeZone,
      };
    }
  } catch {
    // Fallback to local runtime clock below.
  }

  return {
    date: formatDateParts(now.getFullYear(), now.getMonth() + 1, now.getDate()),
    time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    timeZone,
  };
}

export function shiftCalendarDate(dateStr: string, deltaDays: number): string {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatDateParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
