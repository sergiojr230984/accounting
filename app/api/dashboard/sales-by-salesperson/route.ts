import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireReadAccess } from "@/lib/api";
import { isSalesPeriod, isValidTimeZone, localToday, periodRange } from "@/lib/sales-periods";
import Decimal from "decimal.js";

export const dynamic = "force-dynamic";

// How far back the period picker may page. Generous (~10 years of weeks)
// but bounded so a junk ?offset= can't build an absurd Date.
const MAX_LOOKBACK = 520;

/**
 * Sales by salesperson for one week / month / quarter: each employee's
 * invoiced total and invoice count, from CustomerInvoice.employeeId (the
 * "Salesperson" picker on the invoice form).
 *
 * Deliberately open to EVERY authenticated role, including SALES -- the
 * owner wants every salesperson to see the team's performance. That's why
 * this is a separate endpoint from /api/performance, which stays
 * ADMIN/MANAGER-only: that one also exposes commission rates/amounts and
 * per-invoice detail, which this endpoint never returns (see
 * tests/sales-by-salesperson.test.ts). Only totals and counts here.
 *
 * Read-only (GET), so an API key with the existing "performance" scope may
 * also read it -- consistent with the rest of lib/api.ts's read-access model.
 */
export async function GET(request: Request) {
  const access = await requireReadAccess(request, "performance");
  if (access instanceof NextResponse) return access;

  const { searchParams } = new URL(request.url);

  const periodParam = searchParams.get("period") ?? "month";
  if (!isSalesPeriod(periodParam)) {
    return NextResponse.json(
      { error: `Invalid period "${periodParam}". Use week, month, or quarter.` },
      { status: 400 }
    );
  }

  const offsetParam = searchParams.get("offset") ?? "0";
  const offset = Number(offsetParam);
  if (!Number.isInteger(offset) || offset > 0 || offset < -MAX_LOOKBACK) {
    return NextResponse.json(
      { error: `Invalid offset "${offsetParam}". Use 0 (current period) or a negative whole number for earlier periods.` },
      { status: 400 }
    );
  }

  const tzParam = searchParams.get("tz");
  const timeZone = tzParam && isValidTimeZone(tzParam) ? tzParam : "UTC";

  const range = periodRange(periodParam, localToday(new Date(), timeZone), offset);

  const [grouped, employees] = await Promise.all([
    prisma.customerInvoice.groupBy({
      by: ["employeeId"],
      where: { invoiceDate: { gte: range.start, lt: range.end } },
      _sum: { totalAmount: true },
      _count: { _all: true },
    }),
    prisma.employee.findMany({
      select: { id: true, name: true, email: true, active: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const statsById = new Map<string | null, { salesTotal: Decimal; invoiceCount: number }>();
  for (const g of grouped) {
    statsById.set(g.employeeId, {
      salesTotal: new Decimal((g._sum.totalAmount ?? 0).toString()),
      invoiceCount: g._count._all,
    });
  }

  const companyTotal = Array.from(statsById.values()).reduce(
    (sum, s) => sum.plus(s.salesTotal),
    new Decimal(0)
  );
  const companyCount = Array.from(statsById.values()).reduce((sum, s) => sum + s.invoiceCount, 0);

  const share = (amount: Decimal) =>
    companyTotal.isZero() ? 0 : amount.dividedBy(companyTotal).times(100).toDecimalPlaces(1).toNumber();

  // Every active employee gets a row (a zero is still "their performance"),
  // plus any inactive one who still has sales in this period so the rows
  // always add up to the company total.
  const rows = employees
    .filter((e) => e.active || statsById.has(e.id))
    .map((e) => {
      const s = statsById.get(e.id) ?? { salesTotal: new Decimal(0), invoiceCount: 0 };
      return {
        employeeId: e.id as string | null,
        employeeName: e.name,
        salesTotal: s.salesTotal.toFixed(2),
        invoiceCount: s.invoiceCount,
        sharePct: share(s.salesTotal),
      };
    })
    .sort(
      (a, b) =>
        new Decimal(b.salesTotal).comparedTo(a.salesTotal) ||
        b.invoiceCount - a.invoiceCount ||
        a.employeeName.localeCompare(b.employeeName)
    );

  // Invoices saved with no salesperson picked -- shown as their own row so
  // the table reconciles to the company total and missing assignments are
  // visible instead of silently dropped.
  const unassigned = statsById.get(null);
  if (unassigned && unassigned.invoiceCount > 0) {
    rows.push({
      employeeId: null,
      employeeName: "Unassigned",
      salesTotal: unassigned.salesTotal.toFixed(2),
      invoiceCount: unassigned.invoiceCount,
      sharePct: share(unassigned.salesTotal),
    });
  }

  // Same email match lib/api.ts's scopeInvoicesToOwnEmployee() uses (User
  // has no relation to Employee; both have a unique email) -- only used to
  // highlight "you" in the table, never to filter it.
  let viewerRole: string | null = null;
  let viewerEmployeeId: string | null = null;
  if (access.via === "session") {
    viewerRole = access.session.user.role ?? null;
    const email = (access.session.user.email ?? "").toLowerCase().trim();
    if (email) {
      viewerEmployeeId = employees.find((e) => (e.email ?? "").toLowerCase().trim() === email)?.id ?? null;
    }
  }

  return NextResponse.json({
    period: periodParam,
    offset,
    label: range.label,
    startDate: range.startDate,
    endDate: range.endDate,
    totals: { salesTotal: companyTotal.toFixed(2), invoiceCount: companyCount },
    rows,
    viewerRole,
    viewerEmployeeId,
  });
}
