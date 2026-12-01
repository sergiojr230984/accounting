"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  FileText,
  ShoppingCart,
  Users,
  Receipt,
  Sliders,
} from "lucide-react";
import InteractiveTrendChart, { type ChartPoint, type Granularity } from "@/components/InteractiveTrendChart";
import DailySalesCard, { type TodaySales } from "@/components/DailySalesCard";
import SalesByPersonCard from "@/components/SalesByPersonCard";
import { formatCurrency } from "@/lib/money";

interface DashboardData {
  totalIncome: string;
  totalCOGS: string;
  totalServices: string;
  totalOperating: string;
  totalOther: string;
  grossProfit: string;
  netProfit: string;
  unpaidCustomerCount: number;
  unpaidCustomerTotal: string;
  unpaidSupplierCount: number;
  unpaidSupplierTotal: string;
  totalSupplierExpenses: string;
  chart: ChartPoint[];
}

const GRANULARITIES: { value: Granularity; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];

const QUICK_ACTIONS = [
  {
    href: "/invoices/customer/new",
    label: "Create invoice",
    icon: FileText,
    bg: "bg-brand-50 hover:bg-brand-100",
    text: "text-brand-700",
    iconBg: "bg-brand-200",
  },
  {
    href: "/invoices/supplier/new",
    label: "Add bill",
    icon: Receipt,
    bg: "bg-orange-50 hover:bg-orange-100",
    text: "text-orange-700",
    iconBg: "bg-orange-200",
  },
  {
    href: "/customers",
    label: "Add customer",
    icon: Users,
    bg: "bg-green-50 hover:bg-green-100",
    text: "text-green-700",
    iconBg: "bg-green-200",
  },
  {
    href: "/employees",
    label: "Add employee",
    icon: ShoppingCart,
    bg: "bg-purple-50 hover:bg-purple-100",
    text: "text-purple-700",
    iconBg: "bg-purple-200",
  },
];

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const { data: session } = useSession();
  const [data, setData] = useState<DashboardData | null>(null);
  const [todayData, setTodayData] = useState<TodaySales | null>(null);
  // The granularity the currently-displayed chart data was actually fetched
  // with -- kept separate from `granularity` (the button state) so the
  // chart never renders one granularity's data with another granularity's
  // label format (or the wrong chart component entirely) while a new
  // request is still in flight.
  const [chartGranularity, setChartGranularity] = useState<Granularity>("monthly");
  const [loading, setLoading] = useState(true);
  const [granularity, setGranularity] = useState<Granularity>("monthly");
  // Server-verified role, reported by the sales-by-salesperson request (same
  // DB-backed role lib/api.ts enforces). Until it arrives, fall back to the
  // client session's role so an ADMIN doesn't see the P&L flicker in.
  const [viewerRole, setViewerRole] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        if (granularity === "daily") {
          // Daily gets its own hour-by-hour "Net sales" view (today vs. the
          // same weekday last week) instead of the multi-series trend chart
          // -- /api/dashboard is still called for the P&L summary's
          // all-time totals below, which don't depend on granularity.
          // The server runs in UTC (Railway etc.), so "today" has to be
          // computed against the viewer's own local day/hour -- otherwise
          // afternoon/evening sales that are still "today" locally land on
          // the server's next UTC calendar day and silently disappear.
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          const [dashRes, todayRes] = await Promise.all([
            fetch(`/api/dashboard`),
            fetch(`/api/dashboard/today?tz=${encodeURIComponent(tz)}`),
          ]);
          const dash = dashRes.ok ? await dashRes.json() : null;
          const today = todayRes.ok ? await todayRes.json() : null;
          if (!cancelled) {
            setData(dash);
            setTodayData(today);
            setChartGranularity("daily");
          }
        } else {
          const dashRes = await fetch(`/api/dashboard?granularity=${granularity}`);
          // A non-ok response (e.g. 403 for a role that can't see
          // company-wide P&L) still has a JSON body, but it's an error
          // object, not real DashboardData -- setting it directly used to
          // crash the whole page downstream (e.g. formatCurrency(undefined)
          // throwing a DecimalError).
          const dash = dashRes.ok ? await dashRes.json() : null;
          if (!cancelled) {
            setData(dash);
            setTodayData(null);
            setChartGranularity(granularity);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [granularity]);

  const profitPositive = data ? parseFloat(data.netProfit) >= 0 : true;
  const firstName = (session?.user?.name ?? "").split(" ")[0];
  const sessionRole = (session?.user as { role?: string } | undefined)?.role ?? null;
  // The dashboard is now open to every role (for Sales by salesperson), but
  // the quick actions, cash-flow chart and P&L stay exactly as before:
  // ADMIN only -- the sidebar used to hide this whole page from MANAGER and
  // SALES, and that company-financials visibility hasn't changed.
  const isAdmin = (viewerRole ?? sessionRole) === "ADMIN";

  return (
    <div className="space-y-8 max-w-7xl">
      {/* Greeting */}
      <div>
        <h1 className="text-3xl font-bold text-gray-900">
          {greeting()}{firstName ? `, ${firstName}` : ""}
        </h1>
      </div>

      {/* Quick action cards */}
      {isAdmin && (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {QUICK_ACTIONS.map(({ href, label, icon: Icon, bg, text, iconBg }) => (
          <Link
            key={href}
            href={href}
            className={`${bg} ${text} rounded-2xl px-5 py-4 flex items-center gap-3 transition-colors font-medium`}
          >
            <div className={`${iconBg} w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0`}>
              <Icon className="w-4.5 h-4.5" strokeWidth={2.5} />
            </div>
            <span className="text-sm">{label}</span>
          </Link>
        ))}
      </div>
      )}

      {/* Sales by salesperson -- every role */}
      <SalesByPersonCard onViewerRole={setViewerRole} />

      {/* Insights */}
      {isAdmin && (
      <div>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-2xl font-bold text-gray-900">Insights for you</h2>
          <div className="flex items-center gap-1.5 rounded-lg border border-gray-200 p-0.5">
            <Sliders className="w-3.5 h-3.5 text-gray-400 ml-1.5" />
            {GRANULARITIES.map(({ value, label }) => (
              <button
                key={value}
                onClick={() => setGranularity(value)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  granularity === value ? "bg-gray-900 text-white" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Cash flow -- keeps showing the previous granularity's data,
            dimmed, while a new one loads instead of flashing empty. */}
        {chartGranularity === "daily"
          ? todayData && (
              <div className={loading ? "opacity-50 transition-opacity" : "transition-opacity"}>
                <DailySalesCard data={todayData} />
              </div>
            )
          : data && (
              <div className={loading ? "opacity-50 transition-opacity" : "transition-opacity"}>
                <InteractiveTrendChart data={data.chart} granularity={chartGranularity} />
              </div>
            )}
      </div>
      )}

      {/* P&L summary */}
      {isAdmin && data && (
        <div>
          <h2 className="text-2xl font-bold text-gray-900 mb-4">Profit & Loss</h2>
          <div className="card">
            <div className="space-y-2.5">
              <div className="flex justify-between text-sm">
                <span className="text-gray-600">Total Income</span>
                <span className="font-semibold text-green-700">{formatCurrency(data.totalIncome)}</span>
              </div>
              <div className="flex justify-between text-sm pl-4">
                <span className="text-gray-500">Less: Cost of Goods Sold</span>
                <span className="font-medium text-red-600">({formatCurrency(data.totalCOGS)})</span>
              </div>
              <div className="flex justify-between text-sm font-semibold border-t border-gray-100 pt-2.5">
                <span className="text-gray-900">= Gross Profit</span>
                <span className={parseFloat(data.grossProfit) >= 0 ? "text-green-700" : "text-red-700"}>
                  {formatCurrency(data.grossProfit)}
                </span>
              </div>
              <div className="flex justify-between text-sm pl-4">
                <span className="text-gray-500">Less: Services Expense</span>
                <span className="font-medium text-red-600">({formatCurrency(data.totalServices)})</span>
              </div>
              <div className="flex justify-between text-sm pl-4">
                <span className="text-gray-500">Less: Operating Expenses</span>
                <span className="font-medium text-red-600">({formatCurrency(data.totalOperating)})</span>
              </div>
              <div className="flex justify-between font-bold border-t border-gray-100 pt-3 text-base">
                <span className="text-gray-900">= Net Profit</span>
                <span className={profitPositive ? "text-green-700" : "text-red-700"}>
                  {formatCurrency(data.netProfit)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
