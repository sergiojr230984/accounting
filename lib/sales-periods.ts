// Pure, dependency-free period math for the "Sales by salesperson" dashboard
// card (app/api/dashboard/sales-by-salesperson/route.ts). Kept separate so
// the boundaries can be unit-tested without a server or database.
//
// CustomerInvoice.invoiceDate is a calendar date: the invoice forms send a
// plain "YYYY-MM-DD" and the routes store `new Date("YYYY-MM-DD")`, i.e. UTC
// midnight of that day. So periods here are calendar-date ranges expressed
// as UTC-midnight instants -- [start, end) -- never shifted by the viewer's
// time zone. The viewer's zone is only used to decide what "today" is (and
// therefore which week/month/quarter is the current one), so a late-evening
// view in the US doesn't jump ahead to the server's next UTC day.

export type SalesPeriod = "week" | "month" | "quarter";

export const SALES_PERIODS: readonly SalesPeriod[] = ["week", "month", "quarter"] as const;

export function isSalesPeriod(value: unknown): value is SalesPeriod {
  return typeof value === "string" && (SALES_PERIODS as readonly string[]).includes(value);
}

export interface PeriodRange {
  /** Inclusive start, UTC midnight of the first day. */
  start: Date;
  /** Exclusive end, UTC midnight of the day after the last day. */
  end: Date;
  /** First day, YYYY-MM-DD. */
  startDate: string;
  /** Last day (inclusive), YYYY-MM-DD. */
  endDate: string;
  label: string;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date (Y, M0, D) that `now` falls on in `timeZone`. */
export function localToday(now: Date, timeZone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { y: get("year"), m: get("month") - 1, d: get("day") };
}

function ymd(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function shortDay(date: Date): string {
  return `${MONTHS_SHORT[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/**
 * The range for `period`, `offset` periods away from the one containing
 * `today` (0 = current, -1 = previous, ...). Weeks run Monday–Sunday;
 * quarters are calendar quarters (Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec).
 */
export function periodRange(
  period: SalesPeriod,
  today: { y: number; m: number; d: number },
  offset = 0
): PeriodRange {
  let start: Date;
  let end: Date;
  let label: string;

  if (period === "week") {
    const t = new Date(Date.UTC(today.y, today.m, today.d));
    const daysSinceMonday = (t.getUTCDay() + 6) % 7;
    start = new Date(Date.UTC(today.y, today.m, today.d - daysSinceMonday + offset * 7));
    end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + 7));
    const last = new Date(end.getTime() - 86_400_000);
    label = `Week of ${shortDay(start)} – ${shortDay(last)}, ${last.getUTCFullYear()}`;
  } else if (period === "month") {
    start = new Date(Date.UTC(today.y, today.m + offset, 1));
    end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    label = `${MONTHS_LONG[start.getUTCMonth()]} ${start.getUTCFullYear()}`;
  } else {
    const quarterStartMonth = Math.floor(today.m / 3) * 3;
    start = new Date(Date.UTC(today.y, quarterStartMonth + offset * 3, 1));
    end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 1));
    const q = Math.floor(start.getUTCMonth() / 3) + 1;
    const lastMonth = MONTHS_SHORT[start.getUTCMonth() + 2];
    label = `Q${q} ${start.getUTCFullYear()} (${MONTHS_SHORT[start.getUTCMonth()]} – ${lastMonth})`;
  }

  return {
    start,
    end,
    startDate: ymd(start),
    endDate: ymd(new Date(end.getTime() - 86_400_000)),
    label,
  };
}
