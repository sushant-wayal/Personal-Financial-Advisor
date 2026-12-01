"use client";

import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useWebAlert } from "@/src/providers/AlertProvider";

export default function SubscriptionsClient() {
    const [subs, setSubs] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showAdd, setShowAdd] = useState(false);
    const [merchant, setMerchant] = useState("");
    const [amount, setAmount] = useState("");
    const [interval, setInterval] = useState("monthly");
    const [includeInEf, setIncludeInEf] = useState(true);
    const [saving, setSaving] = useState(false);
    const { showConfirm } = useWebAlert();

    async function load() {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(`/api/subscriptions`);
            const data = await res.json();
            setSubs(data.subscriptions || []);
        } catch (e: any) {
            setError(String(e));
        } finally {
            setLoading(false);
        }
    }

    async function runDetect() {
        setLoading(true);
        try {
            await fetch(`/api/subscriptions/detect`, { method: "POST" });
            await load();
        } catch (e: any) {
            setError(String(e));
        } finally {
            setLoading(false);
        }
    }

    async function handleAdd(e: React.FormEvent) {
        e.preventDefault();
        setSaving(true);
        setError(null);
        try {
            const res = await fetch(`/api/subscriptions`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    merchant: merchant.trim(),
                    amount: Number(amount),
                    interval,
                    includeInEf,
                }),
            });
            const payload = await res.json();
            if (!res.ok) throw new Error(payload.error || "Failed to add recurring commitment");
            setMerchant("");
            setAmount("");
            setInterval("monthly");
            setIncludeInEf(true);
            setShowAdd(false);
            await load();
        } catch (e: any) {
            setError(e?.message || String(e));
        } finally {
            setSaving(false);
        }
    }

    async function toggleActive(id: string, active: boolean) {
        try {
            await fetch(`/api/subscriptions`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id, data: { active: !active } }),
            });
            await load();
        } catch (e: any) {
            setError(String(e));
        }
    }

    async function toggleIncludeInEf(id: string, currentInclude: boolean) {
        try {
            await fetch(`/api/subscriptions`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id, data: { includeInEf: !currentInclude } }),
            });
            await load();
        } catch (e: any) {
            setError(String(e));
        }
    }

    async function remove(id: string) {
        const ok = await showConfirm({
            title: "Delete Subscription",
            description: "Are you sure you want to delete this recurring commitment? This cannot be undone.",
            confirmText: "Delete",
            variant: "destructive",
        });
        if (!ok) return;
        try {
            await fetch(`/api/subscriptions`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
            await load();
        } catch (e: any) {
            setError(String(e));
        }
    }

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        load();
    }, []);

    return (
        <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
                <Button onClick={load} variant="secondary" className={"rounded-lg"}>Refresh</Button>
                <Button onClick={runDetect} className={"rounded-lg"}>Run Detection</Button>
                <Button onClick={() => setShowAdd((v) => !v)} variant="outline" className={"rounded-lg"}>
                    {showAdd ? "Cancel" : "+ Add Recurring Commitment"}
                </Button>
                {loading && <div className="text-xs text-slate-400">Loading...</div>}
            </div>

            {showAdd && (
                <Card className="bg-muted/30 border-border/60">
                    <CardContent className="p-4">
                        <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-4 items-end">
                            <div className="space-y-1">
                                <label className="text-xs text-muted-foreground">Payee / Commitment</label>
                                <Input
                                    value={merchant}
                                    onChange={(e) => setMerchant(e.target.value)}
                                    placeholder="e.g., Flat Rent, Family Support, Maid"
                                    required
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs text-muted-foreground">Amount (₹)</label>
                                <Input
                                    type="number"
                                    min="1"
                                    value={amount}
                                    onChange={(e) => setAmount(e.target.value)}
                                    placeholder="10000"
                                    required
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs text-muted-foreground">Cadence</label>
                                <select
                                    value={interval}
                                    onChange={(e) => setInterval(e.target.value)}
                                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                                >
                                    <option value="weekly">Weekly (× 52/12)</option>
                                    <option value="biweekly">Biweekly (× 26/12)</option>
                                    <option value="monthly">Monthly</option>
                                    <option value="quarterly">Quarterly (÷ 3)</option>
                                    <option value="annual">Annual (÷ 12)</option>
                                </select>
                            </div>
                            <div className="flex items-center gap-2">
                                <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={includeInEf}
                                        onChange={(e) => setIncludeInEf(e.target.checked)}
                                    />
                                    Include in EF
                                </label>
                                <Button type="submit" disabled={saving} className="rounded-lg ml-auto">
                                    {saving ? "Saving..." : "Save"}
                                </Button>
                            </div>
                        </form>
                    </CardContent>
                </Card>
            )}

            {error && <div className="text-sm text-rose-400">{error}</div>}

            {subs.length === 0 && !loading && <div className="text-sm text-slate-500">No subscriptions or recurring commitments found.</div>}

            {subs.map((s) => (
                <Card key={s.id} className="bg-muted/40">
                    <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between px-4 py-3">
                        <div>
                            <div className="flex items-center gap-2">
                                <span className="font-medium text-foreground">{s.merchant}</span>
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-mono ${
                                    s.includeInEf !== false
                                        ? "bg-emerald-500/15 text-emerald-300"
                                        : "bg-slate-700/60 text-slate-400"
                                }`}>
                                    {s.includeInEf !== false ? "EF Included" : "EF Excluded"}
                                </span>
                            </div>
                            <div className="text-xs text-muted-foreground">
                                ₹{Math.round(s.amount).toLocaleString("en-IN")} • {s.interval}
                                {s.interval !== "monthly" && s.monthlyEquivalent
                                    ? ` (₹${Math.round(s.monthlyEquivalent).toLocaleString("en-IN")}/mo)`
                                    : ""}
                            </div>
                            <div className="text-xs text-muted-foreground">Next: {s.nextCharge ? new Date(s.nextCharge).toLocaleDateString() : "-"}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                size="sm"
                                className="rounded-lg"
                                variant="outline"
                                onClick={() => toggleIncludeInEf(s.id, s.includeInEf !== false)}
                            >
                                {s.includeInEf !== false ? "Exclude EF" : "Include EF"}
                            </Button>
                            <Button size="sm" className="rounded-lg" variant={s.active ? "destructive" : "outline"} onClick={() => toggleActive(s.id, s.active)}>
                                {s.active ? "Disable" : "Enable"}
                            </Button>
                            <Button size="sm" className="rounded-lg" variant="ghost" onClick={() => remove(s.id)}>Delete</Button>
                        </div>
                    </CardContent>
                </Card>
            ))}
        </div>
    );
}
