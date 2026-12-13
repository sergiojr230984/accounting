import { describe, it, expect, beforeAll } from "vitest";
import { loginAs, TestSession } from "./helpers/client";

/**
 * A SALES login is linked to its Employee ("sales rep") record ONLY by
 * matching email (lib/api.ts's scopeInvoicesToOwnEmployee). Production
 * incident 2026-12-13: a new SALES user was created with login email
 * "sama@…" while their Employee record said "Samary@…". Every invoice they
 * tried to create failed with "Selected sales rep no longer exists. Please
 * pick another." -- misleading, since the rep they picked does exist and
 * the server ignores a SALES user's pick anyway. The real problem (login
 * not linked to any Employee) was invisible to them and to the admin.
 */

let admin: TestSession;
const stamp = Date.now();
const loginEmail = `sama-${stamp}@test.local`;
const employeeEmail = `samary-${stamp}@test.local`;
const password = "samaryTest#1pw";
let employeeId: string;
let customerId: string;

function invoiceBody(employee: string | null) {
  return {
    customerId,
    invoiceDate: "2026-12-13",
    dueDate: "2026-12-13",
    employeeId: employee,
    items: [{ description: "sofa y love seat", quantity: "1", unitPrice: "1500" }],
  };
}

beforeAll(async () => {
  admin = await loginAs("admin@lacuevita.com", "admin123");
  const user = await admin.postJson("/api/users", { name: "Samary", email: loginEmail, password, role: "SALES" });
  expect(user.status).toBe(201);
  const emp = await admin.postJson<{ id: string }>("/api/employees", {
    name: `Samary ${stamp}`,
    email: employeeEmail,
    commissionRate: "0.03",
  });
  expect(emp.status).toBe(201);
  employeeId = emp.body.id;
  const cust = await admin.postJson<{ id: string }>("/api/customers", { name: `Linking Test Co ${stamp}` });
  customerId = cust.body.id;
});

describe("SALES user whose login email doesn't match any Employee record", () => {
  it("gets a clear 'not linked' error naming their login email, not 'sales rep no longer exists'", async () => {
    const sales = await loginAs(loginEmail, password);
    // Picking a real, existing rep in the dropdown -- exactly what happened in production.
    const { status, body } = await sales.postJson<{ error: string; code?: string }>(
      "/api/invoices/customer",
      invoiceBody(employeeId)
    );
    expect(status).toBe(400);
    expect(body.code).toBe("sales_rep_not_linked");
    expect(body.error).not.toMatch(/no longer exists/);
    expect(body.error).toContain(loginEmail);
  });

  it("can create invoices as soon as an admin makes the Employee email match the login (case-insensitive)", async () => {
    const fix = await admin.postJson(
      `/api/employees/${employeeId}`,
      { email: loginEmail.toUpperCase() },
      "PATCH"
    );
    expect(fix.status).toBe(200);

    const sales = await loginAs(loginEmail, password);
    const { status, body } = await sales.postJson<{ id: string; employeeId: string | null }>(
      "/api/invoices/customer",
      invoiceBody(null)
    );
    expect(status).toBe(201);
    // Credited to their own rep record automatically.
    const inv = await admin.getJson<{ employeeId: string | null }>(`/api/invoices/customer/${body.id}`);
    expect(inv.body.employeeId).toBe(employeeId);
  });
});

describe("ADMIN picking a rep that really was deleted still gets the original message", () => {
  it("keeps 'no longer exists' for a genuinely missing employee id", async () => {
    const { status, body } = await admin.postJson<{ error: string }>(
      "/api/invoices/customer",
      invoiceBody("does-not-exist-id")
    );
    expect(status).toBe(400);
    expect(body.error).toMatch(/no longer exists/);
  });
});
