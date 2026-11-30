import { describe, it, expect, beforeAll } from "vitest";
import { loginAs, anonymousSession, TestSession } from "./helpers/client";
import { TEST_SALES_PASSWORD } from "./setup/seed-test-fixtures";
import { BASE_URL } from "./setup/global-setup";
import { periodRange, localToday } from "../lib/sales-periods";

/**
 * Dashboard "Sales by salesperson" card (app/api/dashboard/sales-by-salesperson).
 * Open to every role -- unlike /api/performance, which stays ADMIN/MANAGER
 * only because it exposes commission (see tests/permissions.test.ts).
 */

interface Row {
  employeeId: string | null;
  employeeName: string;
  salesTotal: string;
  invoiceCount: number;
  sharePct: number;
}
interface Report {
  period: string;
  label: string;
  startDate: string;
  endDate: string;
  totals: { salesTotal: string; invoiceCount: number };
  rows: Row[];
  viewerRole: string | null;
  viewerEmployeeId: string | null;
}

const ENDPOINT = "/api/dashboard/sales-by-salesperson";

describe("period boundaries (lib/sales-periods.ts)", () => {
  it("a week runs Monday through Sunday, even across a month/year boundary", () => {
    // Thu 2026-01-01 -> week of Mon 2025-12-29 .. Sun 2026-01-04
    const r = periodRange("week", { y: 2026, m: 0, d: 1 });
    expect(r.startDate).toBe("2025-12-29");
    expect(r.endDate).toBe("2026-01-04");
    expect(r.start.toISOString()).toBe("2025-12-29T00:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-01-05T00:00:00.000Z");
  });

  it("a Sunday belongs to the week that started the previous Monday", () => {
    const r = periodRange("week", { y: 2026, m: 10, d: 29 }); // Sun 2026-11-29
    expect(r.startDate).toBe("2026-11-23");
    expect(r.endDate).toBe("2026-11-29");
  });

  it("a Monday starts its own week", () => {
    const r = periodRange("week", { y: 2026, m: 10, d: 30 }); // Mon 2026-11-30
    expect(r.startDate).toBe("2026-11-30");
    expect(r.endDate).toBe("2026-12-06");
    expect(r.label).toBe("Week of Nov 30 – Dec 6, 2026");
  });

  it("month offsets step back across a year boundary", () => {
    const r = periodRange("month", { y: 2026, m: 1, d: 15 }, -2); // Feb 2026, two back
    expect(r.startDate).toBe("2025-12-01");
    expect(r.endDate).toBe("2025-12-31");
    expect(r.label).toBe("December 2025");
  });

  it("handles a leap-year February", () => {
    const r = periodRange("month", { y: 2028, m: 1, d: 10 });
    expect(r.endDate).toBe("2028-02-29");
  });

  it("quarters are calendar quarters (3 months)", () => {
    const q4 = periodRange("quarter", { y: 2026, m: 10, d: 30 });
    expect(q4.startDate).toBe("2026-10-01");
    expect(q4.endDate).toBe("2026-12-31");
    expect(q4.label).toBe("Q4 2026 (Oct – Dec)");

    const prev = periodRange("quarter", { y: 2026, m: 0, d: 5 }, -1);
    expect(prev.startDate).toBe("2025-10-01");
    expect(prev.endDate).toBe("2025-12-31");
  });

  it("'today' follows the viewer's time zone, not the server's UTC clock", () => {
    // 2026-12-01 02:00 UTC is still Nov 30 evening in New York.
    const now = new Date("2026-12-01T02:00:00Z");
    expect(localToday(now, "UTC")).toEqual({ y: 2026, m: 11, d: 1 });
    expect(localToday(now, "America/New_York")).toEqual({ y: 2026, m: 10, d: 30 });
  });
});

// --- Integration: real server, real DB -------------------------------------

let admin: TestSession;
let manager: TestSession;
let sales1: TestSession;
let empA: string;
let empB: string;
const stamp = Date.now();

// Offsets (relative to the current UTC period) for fixed dates in 2024, so
// this test is deterministic no matter what day it runs.
function monthOffset(y: number, m0: number): number {
  const now = new Date();
  return y * 12 + m0 - (now.getUTCFullYear() * 12 + now.getUTCMonth());
}
function quarterOffset(y: number, m0: number): number {
  const now = new Date();
  return y * 4 + Math.floor(m0 / 3) - (now.getUTCFullYear() * 4 + Math.floor(now.getUTCMonth() / 3));
}
function weekOffset(mondayIso: string): number {
  const now = new Date();
  const thisMonday = periodRange("week", { y: now.getUTCFullYear(), m: now.getUTCMonth(), d: now.getUTCDate() }).start;
  return Math.round((new Date(`${mondayIso}T00:00:00Z`).getTime() - thisMonday.getTime()) / (7 * 86_400_000));
}

async function report(session: TestSession, query: string) {
  return session.getJson<Report>(`${ENDPOINT}?tz=UTC&${query}`);
}

function sumRows(rows: Row[]) {
  return {
    total: rows.reduce((s, r) => s + Math.round(parseFloat(r.salesTotal) * 100), 0),
    count: rows.reduce((s, r) => s + r.invoiceCount, 0),
  };
}

beforeAll(async () => {
  admin = await loginAs("admin@lacuevita.com", "admin123");
  manager = await loginAs("manager@bizledger.com", "manager123");
  sales1 = await loginAs("sales1@test.local", TEST_SALES_PASSWORD);

  const a = await admin.postJson<{ id: string }>("/api/employees", { name: `Ali-Sw ${stamp}`, commissionRate: "0.1" });
  const b = await admin.postJson<{ id: string }>("/api/employees", { name: `Bea ${stamp}`, commissionRate: "0.05" });
  expect(a.status).toBe(201);
  expect(b.status).toBe(201);
  empA = a.body.id;
  empB = b.body.id;

  const cust = await admin.postJson<{ id: string }>("/api/customers", { name: `Sales Report Co ${stamp}` });

  const make = async (employeeId: string | null, invoiceDate: string, unitPrice: string) => {
    const res = await admin.postJson("/api/invoices/customer", {
      customerId: cust.body.id,
      invoiceDate,
      dueDate: invoiceDate,
      employeeId,
      items: [{ description: "Sales report item", quantity: "1", unitPrice }],
    });
    expect(res.status).toBe(201);
  };

  // Week of Mon 2024-05-13 .. Sun 2024-05-19
  await make(empA, "2024-05-13", "100.00");
  await make(empA, "2024-05-19", "250.50");
  // Next week, same month
  await make(empA, "2024-05-20", "50.00");
  // Previous month, same quarter (Q2 2024)
  await make(empB, "2024-04-30", "75.00");
  // No salesperson picked
  await make(null, "2024-05-15", "10.00");
});

describe("access -- every role can see the team's sales", () => {
  it("SALES can read it", async () => {
    const { status, body } = await report(sales1, "period=month");
    expect(status).toBe(200);
    expect(body.viewerRole).toBe("SALES");
  });

  it("MANAGER can read it", async () => {
    const { status } = await report(manager, "period=month");
    expect(status).toBe(200);
  });

  it("ADMIN can read it", async () => {
    const { status, body } = await report(admin, "period=month");
    expect(status).toBe(200);
    expect(body.viewerRole).toBe("ADMIN");
  });

  it("an anonymous caller gets a JSON 401, not a redirect", async () => {
    const { status } = await anonymousSession().getJson(`${ENDPOINT}?period=month`);
    expect(status).toBe(401);
  });

  it("never exposes commission data, even though SALES can read it", async () => {
    const { body } = await report(sales1, `period=month&offset=${monthOffset(2024, 4)}`);
    // Field names, not raw text -- an employee can legitimately be *named*
    // anything (permissions.test.ts creates one called "Commission Leak Test").
    const keys = [...Object.keys(body), ...body.rows.flatMap((r) => Object.keys(r))];
    expect(keys.some((k) => /commission/i.test(k))).toBe(false);
    expect(body.rows.length).toBeGreaterThan(0);
  });

  it("highlights the viewer's own salesperson row", async () => {
    const { body } = await report(sales1, "period=month");
    const own = body.rows.find((r) => r.employeeName === "Sales Rep One");
    expect(own).toBeTruthy();
    expect(body.viewerEmployeeId).toBe(own!.employeeId);
  });

  it("/api/performance (with commissions) is still ADMIN/MANAGER only", async () => {
    const { status } = await sales1.getJson("/api/performance");
    expect(status).toBe(403);
  });
});

describe("totals per salesperson", () => {
  it("week: only invoices dated Monday through Sunday", async () => {
    const { status, body } = await report(sales1, `period=week&offset=${weekOffset("2024-05-13")}`);
    expect(status).toBe(200);
    expect(body.startDate).toBe("2024-05-13");
    expect(body.endDate).toBe("2024-05-19");
    const a = body.rows.find((r) => r.employeeId === empA)!;
    expect(a.salesTotal).toBe("350.50");
    expect(a.invoiceCount).toBe(2);
    const b = body.rows.find((r) => r.employeeId === empB)!;
    expect(b.salesTotal).toBe("0.00"); // active employee with no sales still listed
    expect(b.invoiceCount).toBe(0);
  });

  it("month: the whole calendar month", async () => {
    const { body } = await report(admin, `period=month&offset=${monthOffset(2024, 4)}`);
    expect(body.label).toBe("May 2024");
    const a = body.rows.find((r) => r.employeeId === empA)!;
    expect(a.salesTotal).toBe("400.50");
    expect(a.invoiceCount).toBe(3);
    expect(body.rows.find((r) => r.employeeId === empB)!.invoiceCount).toBe(0);
  });

  it("quarter: three calendar months", async () => {
    const { body } = await report(manager, `period=quarter&offset=${quarterOffset(2024, 4)}`);
    expect(body.startDate).toBe("2024-04-01");
    expect(body.endDate).toBe("2024-06-30");
    const a = body.rows.find((r) => r.employeeId === empA)!;
    const b = body.rows.find((r) => r.employeeId === empB)!;
    expect(a.salesTotal).toBe("400.50");
    expect(a.invoiceCount).toBe(3);
    expect(b.salesTotal).toBe("75.00");
    expect(b.invoiceCount).toBe(1);
  });

  it("invoices with no salesperson show as 'Unassigned', and every row adds up to the total", async () => {
    const { body } = await report(admin, `period=month&offset=${monthOffset(2024, 4)}`);
    const unassigned = body.rows.find((r) => r.employeeId === null);
    expect(unassigned?.employeeName).toBe("Unassigned");
    expect(unassigned!.invoiceCount).toBeGreaterThanOrEqual(1);

    const { total, count } = sumRows(body.rows);
    expect(total).toBe(Math.round(parseFloat(body.totals.salesTotal) * 100));
    expect(count).toBe(body.totals.invoiceCount);
  });

  it("rows are sorted by sales, highest first", async () => {
    const { body } = await report(admin, `period=quarter&offset=${quarterOffset(2024, 4)}`);
    const named = body.rows.filter((r) => r.employeeId !== null).map((r) => parseFloat(r.salesTotal));
    expect(named).toEqual([...named].sort((x, y) => y - x));
  });
});

describe("input validation", () => {
  it("rejects an unknown period", async () => {
    const { status, body } = await admin.getJson<{ error: string }>(`${ENDPOINT}?period=year`);
    expect(status).toBe(400);
    expect(body.error).toMatch(/week, month, or quarter/);
  });

  it("rejects a future offset", async () => {
    const { status } = await admin.getJson(`${ENDPOINT}?period=month&offset=1`);
    expect(status).toBe(400);
  });

  it("rejects a non-integer offset", async () => {
    const { status } = await admin.getJson(`${ENDPOINT}?period=month&offset=abc`);
    expect(status).toBe(400);
  });

  it("falls back to UTC on a bogus time zone instead of erroring", async () => {
    const { status } = await admin.getJson(`${ENDPOINT}?period=week&tz=Not/AZone`);
    expect(status).toBe(200);
  });
});

describe("API key access (read-only, scoped)", () => {
  it("a key with the 'performance' scope can read it; one without cannot", async () => {
    const withScope = await admin.postJson<{ key: string }>("/api/settings/api-keys", {
      label: `sales-by-person ${stamp}`,
      scopes: ["performance"],
    });
    const without = await admin.postJson<{ key: string }>("/api/settings/api-keys", {
      label: `sales-by-person narrow ${stamp}`,
      scopes: ["summary"],
    });
    expect(withScope.status).toBe(201);
    expect(without.status).toBe(201);

    const ok = await fetch(`${BASE_URL}${ENDPOINT}?period=month`, {
      headers: { Authorization: `Bearer ${withScope.body.key}` },
    });
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as Report;
    expect(okBody.viewerRole).toBeNull();

    const denied = await fetch(`${BASE_URL}${ENDPOINT}?period=month`, {
      headers: { Authorization: `Bearer ${without.body.key}` },
    });
    expect(denied.status).toBe(403);
  });
});
