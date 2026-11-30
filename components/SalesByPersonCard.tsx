"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Trophy } from "lucide-react";
import { formatCurrency } from "@/lib/money";
import type { SalesPeriod } from "@/lib/sales-periods";

export interface SalesByPersonRow {
  employeeId: string | null;
  employeeName: string;
  salesTotal: string;
  invoiceCount: number;
  sharePct: number;
}

export interface SalesByPersonData {
  period: SalesPeriod;
  offset: number;
  label: string;
  startDate: string;
  endDate: string;
  totals: { salesTotal: string; invoiceCount: number };
  rows: SalesByPersonRow[];
  viewerRole: string | null;
  viewerEmployeeId: string | null;
}

const PERIODS: { value: SalesPeriod; label: string }[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
];

/**
 * "Sales by salesperson" -- visible to every role on the dashboard. Reads
 * /api/dashboard/sales-by-salesperson, which only returns totals and
 * counts (never commission). `onViewerRole` lets the dashboard page learn
 * the server-verified role from the same request.
 */
export default function SalesByPersonCard({
  onViewerRole,
}: {
  onViewerRole?: (role: string | null) => void;
}) {
  const [period, setPeriod] = useState<SalesPeriod>("month");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<SalesByPersonData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const res = await fetch(
          `/api/dashboard/sales-by-salesperson?period=${period}&offset=${offset}&tz=${encodeURIComponent(tz)}`
        );
        if (!res.ok) {
          // A failed response isn't guaranteed to be JSON (proxy/gateway
          // errors) -- never let res.json() throw past setError.
          const d = await res.json().catch(() => ({}));
          if (!cancelled) setError(d.error ?? `Couldn't load sales by salesperson (error ${res.status}).`);
          return;
        }
        const json = (await res.json()) as SalesByPersonData;
        if (!cancelled) {
          setData(json);
          onViewerRole?.(json.viewerRole);
        }
      } catch {
        if (!cancelled) setError("Couldn't load sales by salesperson. Check your connection and try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // onViewerRole is intentionally not a dependency -- it's a notification
    // callback, and re-fetching whenever the parent re-renders would loop.
  }, [period, offset]);

  function choosePeriod(p: SalesPeriod) {
    setPeriod(p);
    setOffset(0);
  }

  const topSales = data?.rows.find((r) => r.employeeId !== null && parseFloat(r.salesTotal) > 0);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="text-2xl font-bold text-gray-900">Sales by salesperson</h2>
        <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 p-0.5">
          {PERIODS.map(({ value, label }) => (
            <button
              key={value}
              onClick={() => choosePeriod(value)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                period === value ? "bg-gray-900 text-white" : "text-gray-500 hover:text-gray-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="flex items-center justify-between gap-2 mb-4">
          <button
            onClick={() => setOffset((o) => o - 1)}
            className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800"
            aria-label="Previous period"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="text-center">
            <div className="text-sm font-semibold text-gray-900">{data?.label ?? " "}</div>
            {offset === 0 && data && <div className="text-xs text-gray-400">Current {period}</div>}
          </div>
          <button
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
            disabled={offset === 0}
            className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-30 disabled:hover:bg-transparent"
            aria-label="Next period"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-lg bg-red-50 text-red-700 text-sm px-3 py-2 mb-3">{error}</div>
        )}

        {data && (
          <div className={`overflow-x-auto ${loading ? "opacity-50 transition-opacity" : "transition-opacity"}`}>
            {/* style width, not the `w-full` class: globals.css forces every
                table.w-full to min-width 640px on mobile, which would push the
                Sales/Invoices columns off-screen on a phone. This table is
                narrow enough to fit (the Share column hides below sm). */}
            <table className="text-sm" style={{ width: "100%" }}>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-400 border-b border-gray-100">
                  <th className="py-2 pr-3 font-medium">Salesperson</th>
                  <th className="py-2 px-3 font-medium text-right">Sales</th>
                  <th className="py-2 px-3 font-medium text-right">Invoices</th>
                  <th className="py-2 pl-3 font-medium hidden sm:table-cell w-1/4">Share</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-gray-400">
                      No salespeople set up yet.
                    </td>
                  </tr>
                )}
                {data.rows.map((r) => {
                  const isYou = r.employeeId !== null && r.employeeId === data.viewerEmployeeId;
                  const isTop = topSales !== undefined && r.employeeId === topSales.employeeId;
                  return (
                    <tr
                      key={r.employeeId ?? "unassigned"}
                      className={`border-b border-gray-50 last:border-0 ${isYou ? "bg-brand-50" : ""}`}
                    >
                      <td className={`py-2.5 pr-3 ${r.employeeId === null ? "text-gray-400 italic" : "text-gray-900"}`}>
                        <span className="inline-flex items-center gap-1.5">
                          {r.employeeName}
                          {isTop && <Trophy className="w-3.5 h-3.5 text-amber-500" aria-label="Top seller" />}
                          {isYou && (
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-brand-700 bg-brand-100 rounded px-1.5 py-0.5">
                              You
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-gray-900">
                        {formatCurrency(r.salesTotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-gray-700">{r.invoiceCount}</td>
                      <td className="py-2.5 pl-3 hidden sm:table-cell">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-brand-500"
                              style={{ width: `${Math.min(100, Math.max(0, r.sharePct))}%` }}
                            />
                          </div>
                          <span className="text-xs text-gray-500 tabular-nums w-11 text-right">{r.sharePct.toFixed(1)}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200 font-semibold">
                  <td className="pt-2.5 pr-3 text-gray-900">Total</td>
                  <td className="pt-2.5 px-3 text-right tabular-nums text-gray-900">
                    {formatCurrency(data.totals.salesTotal)}
                  </td>
                  <td className="pt-2.5 px-3 text-right tabular-nums text-gray-900">{data.totals.invoiceCount}</td>
                  <td className="pt-2.5 pl-3 hidden sm:table-cell" />
                </tr>
              </tfoot>
            </table>
            <p className="mt-3 text-xs text-gray-400">
              Invoice totals (incl. tax and fees) by invoice date, {data.startDate} to {data.endDate}, credited to
              the salesperson chosen on each invoice.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
