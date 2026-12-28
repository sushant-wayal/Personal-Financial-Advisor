"use client";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/src/components/ui/Card";
import AIInsightsPreview from "./AIInsightsPreview";
import SpendingHeatmap from "./SpendingHeatmap";

const COLORS = ["#38bdf8", "#22c55e", "#f59e0b", "#a855f7", "#f472b6", "#94a3b8"];

async function fetchMonthly() {
    const res = await fetch('/api/analytics/monthly');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data;
}

async function fetchCategories() {
    const res = await fetch('/api/analytics/categories');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data;
}

async function fetchCategoryTrends() {
    const res = await fetch('/api/analytics/category-trends');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data;
}

async function fetchAcceleration() {
    const res = await fetch('/api/analytics/acceleration');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data;
}

async function fetchSeasonality() {
    const res = await fetch('/api/analytics/seasonality');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data;
}

async function fetchBalance() {
    const res = await fetch('/api/analytics/balance');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data ?? { balance: 0, lastMonthDelta: 0, percentChange: 0 };
}

async function fetchSavingsRate() {
    const res = await fetch('/api/analytics/savings-rate');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data ?? {
        currentMonthSavingsRate: 0,
        savingsRateChange: 0,
        savingsRateChangeDirection: "neutral",
        previousMonthHasData: false,
        savingsMessage: "Needs improvement",
    };
}

async function fetchBurnRate() {
    const res = await fetch('/api/analytics/burn-rate');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data ?? {
        burnRate: 0,
        burnRateChange: 0,
        burnRateChangeDirection: "neutral",
        previousPeriodHasData: false,
    };
}

async function fetchRunway() {
    const res = await fetch('/api/analytics/runway');
    if (!res.ok) throw new Error('Failed');
    const d = await res.json();
    return d.data ?? {
        runwayMonths: null,
        previousRunwayMonths: null,
        runwayChange: 0,
        runwayChangeDirection: "neutral",
    };
}

type MonthEndForecast = {
    liveBalance: number;
    currentBalance: number;
    remainingDays: number;
    expectedRemainingIncome: number;
    expectedRemainingExpense: number;
    expectedRemainingScheduled: number;
    expectedRemainingVariable: number;
    salaryInfo?: { status: string; expectedDay: number | null; amount: number; source: string };
    scheduledItems?: Array<{ label: string; amount: number; dueDate: string; type: string }>;
    pendingInflows?: Array<{ label: string; amount: number; expectedDate: string; type: string }>;
    range?: { low: number; high: number };
    weekendFactor?: number;
    confidence?: { level: "HIGH" | "MEDIUM" | "LOW"; score: number; reasons: string[] };
};

async function fetchMonthEndForecast(): Promise<MonthEndForecast | null> {
    const res = await fetch('/api/prediction/monthEnd');
    if (!res.ok) return null;
    const d = await res.json();
    return d.result ?? null;
}

export default function DashboardOverview() {
    const [showForecastDetails, setShowForecastDetails] = React.useState(false);
    const { data: monthly = [], isLoading: loadingMonthly } = useQuery({ queryKey: ["monthlyTrend"], queryFn: fetchMonthly });
    const { data: categories = [], isLoading: loadingCats } = useQuery({ queryKey: ["categoryBreakdown"], queryFn: fetchCategories });
    const { data: categoryTrends = [], isLoading: loadingCategoryTrends } = useQuery({ queryKey: ["categoryTrends"], queryFn: fetchCategoryTrends });
    const { data: accelerationData, isLoading: loadingAcceleration } = useQuery({ queryKey: ["spendingAcceleration"], queryFn: fetchAcceleration });
    const { data: seasonalityData, isLoading: loadingSeasonality } = useQuery({ queryKey: ["seasonalPatterns"], queryFn: fetchSeasonality });
    const { data: balanceData, isLoading: loadingBalance } = useQuery({ queryKey: ["currentBalance"], queryFn: fetchBalance });
    const { data: savingsData, isLoading: loadingSavings } = useQuery({ queryKey: ["monthlySavingsRate"], queryFn: fetchSavingsRate });
    const { data: burnData, isLoading: loadingBurn } = useQuery({ queryKey: ["burnRate"], queryFn: fetchBurnRate });
    const { data: runwayData, isLoading: loadingRunway } = useQuery({ queryKey: ["runway"], queryFn: fetchRunway });
    const { data: forecast } = useQuery({ queryKey: ["monthEndForecast"], queryFn: fetchMonthEndForecast });

    const balance = balanceData?.balance ?? 0;
    const lastMonthDelta = balanceData?.lastMonthDelta ?? 0;
    const percentChange = balanceData?.percentChange ?? 0;
    const isPositive = lastMonthDelta >= 0;
    const savingsRate = savingsData?.currentMonthSavingsRate ?? 0;
    const savingsRateChange = savingsData?.savingsRateChange ?? 0;
    const savingsDirection = savingsData?.savingsRateChangeDirection ?? "neutral";
    const savingsMessage = savingsData?.savingsMessage ?? "Needs improvement";
    const previousMonthHasData = savingsData?.previousMonthHasData ?? false;
    const burnRate = burnData?.burnRate ?? 0;
    const burnRateChange = burnData?.burnRateChange ?? 0;
    const burnRateDirection = burnData?.burnRateChangeDirection ?? "neutral";
    const previousBurnHasData = burnData?.previousPeriodHasData ?? false;
    const runwayMonths = runwayData?.runwayMonths ?? null;
    const previousRunwayMonths = runwayData?.previousRunwayMonths ?? null;
    const runwayChange = runwayData?.runwayChange ?? 0;
    const runwayDirection = runwayData?.runwayChangeDirection ?? "neutral";

    const runwayLabel = runwayMonths === null ? "Unlimited" : `${runwayMonths.toFixed(1)} M`;
    const runwayDeltaLabel = Math.abs(runwayChange).toFixed(1);

    const balanceFormatter = new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });

    const percentFormatter = new Intl.NumberFormat("en-IN", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
    });

    const gridMotion = {
        hidden: { opacity: 0 },
        show: { opacity: 1, transition: { staggerChildren: 0.08 } },
    };

    const itemMotion = {
        hidden: { opacity: 0, y: 12 },
        show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] as const } },
    };

    return (
        <div className="space-y-6">
            <motion.div variants={gridMotion} initial="hidden" animate="show" className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <motion.div variants={itemMotion}>
                    <Card className="h-full">
                        <CardHeader>
                            <CardTitle className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">Balance</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="mt-3 text-3xl font-semibold text-white">
                                {balanceFormatter.format(balance)}
                            </div>
                            {loadingBalance ? (
                                <div className="mt-1 text-sm text-slate-400">Loading balance...</div>
                            ) : (
                                <div className={`mt-1 text-sm ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
                                    {isPositive ? "▲" : "▼"} {balanceFormatter.format(Math.abs(lastMonthDelta))}
                                    {` (${percentFormatter.format(Math.abs(percentChange))}%) vs 30 days ago`}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </motion.div>
                <motion.div variants={itemMotion}>
                    <Card>
                        <CardHeader>
                            <CardTitle className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">Savings Rate (Past 90 Days)</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="mt-3 text-3xl font-semibold text-white">
                                {Math.round(savingsRate)}%
                            </div>
                            {loadingSavings ? (
                                <div className="mt-1 text-sm text-slate-400">Loading savings rate...</div>
                            ) : previousMonthHasData ? (
                                <div className={`mt-1 text-sm ${savingsDirection === "increase" ? "text-emerald-400" : savingsDirection === "decrease" ? "text-rose-400" : "text-slate-400"}`}>
                                    {savingsDirection === "increase" ? "▲" : savingsDirection === "decrease" ? "▼" : "•"} {Math.abs(Math.round(savingsRateChange))}% vs last month
                                </div>
                            ) : (
                                <div className="mt-1 text-sm text-slate-400">No previous month data</div>
                            )}
                            <div className="mt-1 text-sm text-slate-400">{savingsMessage}</div>
                        </CardContent>
                    </Card>
                </motion.div>
                <motion.div variants={itemMotion}>
                    <Card className="h-full">
                        <CardHeader>
                            <CardTitle className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">Burn rate</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="mt-3 text-3xl font-semibold text-white">
                                {balanceFormatter.format(Math.round(burnRate))} / M
                            </div>
                            {loadingBurn ? (
                                <div className="mt-1 text-sm text-slate-400">Loading burn rate...</div>
                            ) : previousBurnHasData ? (
                                <div className={`mt-1 text-sm ${burnRateDirection === "increase" ? "text-rose-400" : burnRateDirection === "decrease" ? "text-emerald-400" : "text-slate-400"}`}>
                                    {burnRateDirection === "increase" ? "▲" : burnRateDirection === "decrease" ? "▼" : "•"} {balanceFormatter.format(Math.abs(Math.round(burnRateChange)))} vs previous period
                                </div>
                            ) : (
                                <div className="mt-1 text-sm text-slate-400">No previous period data</div>
                            )}
                        </CardContent>
                    </Card>
                </motion.div>
                <motion.div variants={itemMotion}>
                    <Card className="h-full">
                        <CardHeader>
                            <CardTitle className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">Runway</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="mt-3 text-3xl font-semibold text-white">{runwayLabel}</div>
                            {loadingRunway ? (
                                <div className="mt-1 text-sm text-slate-400">Loading runway...</div>
                            ) : previousRunwayMonths === null ? (
                                <div className="mt-1 text-sm text-slate-400">No previous period data</div>
                            ) : runwayDirection === "neutral" ? (
                                <div className="mt-1 text-sm text-slate-400">No change vs previous period</div>
                            ) : (
                                <div className={`mt-1 text-sm ${runwayDirection === "increase" ? "text-emerald-400" : "text-rose-400"}`}>
                                    {runwayDirection === "increase" ? "▲" : "▼"} {runwayDeltaLabel} M vs previous period
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </motion.div>
            </motion.div>

            {forecast ? (
                <Card>
                    <CardContent className="p-4">
                        <button
                            type="button"
                            onClick={() => setShowForecastDetails((v) => !v)}
                            className="flex w-full flex-wrap items-center justify-between gap-3 text-left"
                        >
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                                        Month-End Forecast · {forecast.remainingDays}d left
                                    </span>
                                    {forecast.confidence ? (
                                        <span
                                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                                forecast.confidence.level === "HIGH"
                                                    ? "bg-emerald-500/15 text-emerald-300"
                                                    : forecast.confidence.level === "MEDIUM"
                                                        ? "bg-amber-500/15 text-amber-300"
                                                        : "bg-rose-500/15 text-rose-300"
                                            }`}
                                        >
                                            {forecast.confidence.level}
                                        </span>
                                    ) : null}
                                </div>
                                {forecast.range ? (
                                    <div className="mt-1 text-xs text-slate-400">
                                        Range: {balanceFormatter.format(forecast.range.low)} – {balanceFormatter.format(forecast.range.high)}
                                    </div>
                                ) : null}
                            </div>
                            <div className="flex items-center gap-3">
                                <span
                                    className={`text-xl font-semibold ${
                                        forecast.currentBalance >= balance ? "text-emerald-400" : "text-rose-400"
                                    }`}
                                >
                                    {balanceFormatter.format(forecast.currentBalance)}
                                </span>
                                <span className="text-xs text-slate-400">{showForecastDetails ? "Hide ▲" : "Details ▼"}</span>
                            </div>
                        </button>

                        {showForecastDetails ? (
                            <div className="mt-4 space-y-3 border-t border-slate-800 pt-3 text-xs text-slate-300">
                                <div className="grid gap-3 sm:grid-cols-3">
                                    <div className="rounded-lg bg-slate-900/60 p-3">
                                        <div className="text-slate-400">Expected Income</div>
                                        <div className="mt-1 font-semibold text-emerald-400">
                                            +{balanceFormatter.format(forecast.expectedRemainingIncome)}
                                        </div>
                                        {forecast.salaryInfo ? (
                                            <div className="mt-0.5 text-[11px] text-slate-500">
                                                Salary: {forecast.salaryInfo.status}
                                                {forecast.salaryInfo.expectedDay ? ` (day ${forecast.salaryInfo.expectedDay})` : ""}
                                            </div>
                                        ) : null}
                                    </div>
                                    <div className="rounded-lg bg-slate-900/60 p-3">
                                        <div className="text-slate-400">Scheduled Outflows</div>
                                        <div className="mt-1 font-semibold text-rose-400">
                                            -{balanceFormatter.format(forecast.expectedRemainingScheduled)}
                                        </div>
                                        <div className="mt-0.5 text-[11px] text-slate-500">
                                            {forecast.scheduledItems?.length ?? 0} bill/EMI/recurring item(s)
                                        </div>
                                    </div>
                                    <div className="rounded-lg bg-slate-900/60 p-3">
                                        <div className="text-slate-400">Variable Spend Est.</div>
                                        <div className="mt-1 font-semibold text-rose-400">
                                            -{balanceFormatter.format(forecast.expectedRemainingVariable)}
                                        </div>
                                        <div className="mt-0.5 text-[11px] text-slate-500">
                                            {forecast.weekendFactor && Math.abs(forecast.weekendFactor - 1) >= 0.1
                                                ? `Weekend weighted ${forecast.weekendFactor.toFixed(2)}×`
                                                : "Normalized daily rate"}
                                        </div>
                                    </div>
                                </div>

                                {forecast.scheduledItems && forecast.scheduledItems.length > 0 ? (
                                    <div className="space-y-1">
                                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                            Upcoming Scheduled Debits
                                        </div>
                                        <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800/80">
                                            {forecast.scheduledItems.slice(0, 6).map((item, idx) => (
                                                <div key={`${item.label}-${item.dueDate}-${idx}`} className="flex items-center justify-between px-3 py-1.5">
                                                    <span>
                                                        {item.label} <span className="text-slate-500">· {item.dueDate.slice(5)}</span>
                                                    </span>
                                                    <span className="font-medium text-rose-300">-{balanceFormatter.format(item.amount)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ) : null}

                                {forecast.pendingInflows && forecast.pendingInflows.length > 0 ? (
                                    <div className="text-[11px] text-slate-400">
                                        Not counted (uncertain):{" "}
                                        {forecast.pendingInflows
                                            .map((inf) => `${inf.label} (+${balanceFormatter.format(inf.amount)}, ${inf.expectedDate.slice(5)})`)
                                            .join(" · ")}
                                    </div>
                                ) : null}

                                {forecast.confidence?.reasons && forecast.confidence.reasons.length > 0 ? (
                                    <div className="text-[11px] text-slate-500">
                                        {forecast.confidence.reasons.join(" · ")}
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                    </CardContent>
                </Card>
            ) : null}

            <AIInsightsPreview />

            <motion.div variants={gridMotion} initial="hidden" animate="show" className="grid gap-6 lg:grid-cols-3">
                <motion.div variants={itemMotion} className="lg:col-span-2">
                    <Card>
                        <CardHeader>
                            <CardTitle className="text-sm font-semibold text-white">Monthly cashflow</CardTitle>
                            <div className="text-xs text-slate-400">Income vs expense across the last 6 months</div>
                        </CardHeader>
                        <CardContent>
                            <div className="mt-4" style={{ width: "100%", height: 240 }}>
                                <ResponsiveContainer>
                                    <LineChart data={monthly} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                                        <XAxis dataKey="month" tick={{ fill: "#94a3b8", fontSize: 12 }} axisLine={{ stroke: "#1f2937" }} tickLine={false} />
                                        <YAxis tick={{ fill: "#94a3b8", fontSize: 12 }} axisLine={{ stroke: "#1f2937" }} tickLine={false} />
                                        <Tooltip
                                            contentStyle={{
                                                background: "#0b0d10",
                                                border: "1px solid rgba(255,255,255,0.12)",
                                                borderRadius: "10px",
                                                color: "#e5e7eb",
                                            }}
                                        />
                                        <Line type="monotone" dataKey="income" stroke="#22c55e" strokeWidth={2} dot={false} />
                                        <Line type="monotone" dataKey="expense" stroke="#f97316" strokeWidth={2} dot={false} />
                                    </LineChart>
                                </ResponsiveContainer>
                                {loadingMonthly && <div className="mt-3 text-xs text-slate-500">Loading cashflow...</div>}
                            </div>
                        </CardContent>
                    </Card>
                </motion.div>
                <motion.div variants={itemMotion}>
                    <Card className="h-full">
                        <div className="text-sm font-semibold text-white">Category breakdown</div>
                        <div className="text-xs text-slate-400">Last 30 days of spend</div>
                        <div className="mt-4" style={{ width: "100%", height: 220 }}>
                            <ResponsiveContainer>
                                <PieChart>
                                    <Pie data={categories} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} paddingAngle={2}>
                                        {categories.map((entry: any, index: number) => (
                                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                        ))}
                                    </Pie>
                                    <Tooltip
                                        contentStyle={{
                                            background: "#0b0d10",
                                            border: "1px solid rgba(255,255,255,0.12)",
                                            borderRadius: "10px"
                                        }}
                                        itemStyle={{
                                            color: "#e5e7eb"
                                        }}
                                    />
                                </PieChart>
                            </ResponsiveContainer>
                            {loadingCats && <div className="mt-3 text-xs text-slate-500">Loading categories...</div>}
                        </div>
                    </Card>
                </motion.div>
            </motion.div>
            <motion.div variants={gridMotion} initial="hidden" animate="show" className="grid gap-6 lg:grid-cols-3">
                <motion.div variants={itemMotion} className="lg:col-span-2">
                    <Card>
                        <CardHeader>
                            <CardTitle className="text-sm font-semibold text-white">Category trends</CardTitle>
                            <div className="text-xs text-slate-400">Top spending categories across the last 6 months</div>
                        </CardHeader>
                        <CardContent>
                            <div className="mt-4" style={{ width: "100%", height: 260 }}>
                                <ResponsiveContainer>
                                    <LineChart data={categoryTrends} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                                        <XAxis dataKey="month" tick={{ fill: "#94a3b8", fontSize: 12 }} axisLine={{ stroke: "#1f2937" }} tickLine={false} />
                                        <YAxis tick={{ fill: "#94a3b8", fontSize: 12 }} axisLine={{ stroke: "#1f2937" }} tickLine={false} />
                                        <Tooltip
                                            contentStyle={{
                                                background: "#0b0d10",
                                                border: "1px solid rgba(255,255,255,0.12)",
                                                borderRadius: "10px",
                                                color: "#e5e7eb",
                                            }}
                                        />
                                        {Object.keys(categoryTrends[0] || {}).filter((key) => key !== "month").map((category, index) => (
                                            <Line
                                                key={category}
                                                type="monotone"
                                                dataKey={category}
                                                stroke={COLORS[index % COLORS.length]}
                                                strokeWidth={2}
                                                dot={false}
                                            />
                                        ))}
                                    </LineChart>
                                </ResponsiveContainer>
                                {loadingCategoryTrends && <div className="mt-3 text-xs text-slate-500">Loading category trends...</div>}
                            </div>
                        </CardContent>
                    </Card>
                </motion.div>
                <motion.div variants={itemMotion}>
                    <Card className="h-full">
                        <CardHeader>
                            <CardTitle className="text-sm font-semibold text-white">Spend concentration</CardTitle>
                            <div className="text-xs text-slate-400">Largest category share in the last 30 days</div>
                        </CardHeader>
                        <CardContent>
                            {categories.length > 0 ? (
                                <div className="space-y-3">
                                    {categories.slice(0, 4).map((category: any) => {
                                        const total = categories.reduce((sum: number, item: any) => sum + (item.value || 0), 0);
                                        const share = total > 0 ? Math.round((category.value / total) * 100) : 0;
                                        return (
                                            <div key={category.name}>
                                                <div className="flex items-center justify-between text-xs text-slate-300">
                                                    <span>{category.name}</span>
                                                    <span>{share}%</span>
                                                </div>
                                                <div className="mt-1 h-2 rounded-full bg-slate-800">
                                                    <div className="h-2 rounded-full bg-cyan-400" style={{ width: `${share}%` }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="text-sm text-slate-400">No category data yet.</div>
                            )}
                        </CardContent>
                    </Card>
                </motion.div>
            </motion.div>
            <div className="mt-6">
                <Card>
                    <CardContent>
                        <SpendingHeatmap />
                    </CardContent>
                </Card>
            </div>
            <motion.div variants={gridMotion} initial="hidden" animate="show" className="grid gap-6 lg:grid-cols-2">
                <motion.div variants={itemMotion}>
                    <Card className="h-full">
                        <CardHeader>
                            <CardTitle className="text-sm font-semibold text-white">Spending acceleration</CardTitle>
                            <div className="text-xs text-slate-400">Compares recent weekly spend vs the prior 4 weeks</div>
                        </CardHeader>
                        <CardContent>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="rounded-lg bg-slate-900/60 p-3">
                                    <div className="text-xs text-slate-400">This week</div>
                                    <div className="text-lg font-semibold text-white">{loadingAcceleration ? "..." : balanceFormatter.format(accelerationData?.recentAverage ?? 0)}</div>
                                </div>
                                <div className="rounded-lg bg-slate-900/60 p-3">
                                    <div className="text-xs text-slate-400">Prior 4-week average</div>
                                    <div className="text-lg font-semibold text-white">
                                        {loadingAcceleration
                                            ? "..."
                                            : accelerationData?.previousWindowHasData
                                                ? balanceFormatter.format(accelerationData?.previousAverage ?? 0)
                                                : "N/A"}
                                    </div>
                                </div>
                            </div>
                            <div className="mt-4 rounded-lg border border-white/5 bg-slate-900/40 p-3 text-sm text-slate-200">
                                {loadingAcceleration ? (
                                    <span>Loading acceleration metrics...</span>
                                ) : !accelerationData?.previousWindowHasData ? (
                                    <span>
                                        Not enough prior spending history to compute a meaningful acceleration comparison yet.
                                    </span>
                                ) : (
                                    <span>
                                        Weekly spend is <span className={accelerationData?.direction === "increase" ? "text-rose-400" : accelerationData?.direction === "decrease" ? "text-emerald-400" : "text-slate-300"}>
                                            {accelerationData?.direction === "increase" ? "rising" : accelerationData?.direction === "decrease" ? "cooling" : "stable"}
                                        </span>
                                        {" "}by {balanceFormatter.format(Math.abs(accelerationData?.acceleration ?? 0))} ({accelerationData?.accelerationPercent ?? 0}%).
                                    </span>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                </motion.div>

                <motion.div variants={itemMotion}>
                    <Card className="h-full">
                        <CardHeader>
                            <CardTitle className="text-sm font-semibold text-white">Seasonal patterns</CardTitle>
                            <div className="text-xs text-slate-400">Day-of-week and month-of-year spending behavior</div>
                        </CardHeader>
                        <CardContent>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="rounded-lg bg-slate-900/60 p-3">
                                    <div className="text-xs text-slate-400">Peak weekday</div>
                                    <div className="text-lg font-semibold text-white">{loadingSeasonality ? "..." : seasonalityData?.peakWeekday?.day ?? "-"}</div>
                                </div>
                                <div className="rounded-lg bg-slate-900/60 p-3">
                                    <div className="text-xs text-slate-400">Peak month</div>
                                    <div className="text-lg font-semibold text-white">{loadingSeasonality ? "..." : seasonalityData?.peakMonth?.month ?? "-"}</div>
                                </div>
                            </div>
                            <div className="mt-4 rounded-lg border border-white/5 bg-slate-900/40 p-3 text-sm text-slate-200">
                                {loadingSeasonality ? (
                                    <span>Loading seasonality metrics...</span>
                                ) : (
                                    <span>
                                        Weekend spending accounts for <span className="text-cyan-400 font-semibold">{seasonalityData?.weekendShare ?? 0}%</span> of tracked spend.
                                    </span>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                </motion.div>
            </motion.div>
        </div>
    );
}
