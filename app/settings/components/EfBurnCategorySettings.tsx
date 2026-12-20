"use client";

import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, RotateCcw, X } from "lucide-react";

type EfBurnConfigPayload = {
    ok: boolean;
    config?: {
        normalizedCategories: string[];
        essentialCategories: string[];
    };
    availableCategories?: string[];
    defaults?: {
        normalizedCategories: string[];
        essentialCategories: string[];
    };
    emergencyFund?: unknown;
    error?: string;
};

type EfBurnCategorySettingsProps = {
    onSaved?: (emergencyFund: unknown) => void;
};

function normalizeCategory(value: string): string {
    return value.trim().replace(/\s+/g, " ");
}

function categoryKey(value: string): string {
    return normalizeCategory(value).toLowerCase();
}

export function EfBurnCategorySettings({ onSaved }: EfBurnCategorySettingsProps) {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [availableCategories, setAvailableCategories] = useState<string[]>([]);
    const [defaultOptions, setDefaultOptions] = useState<string[]>([]);
    const [normalizedCategories, setNormalizedCategories] = useState<string[]>([]);
    const [essentialCategories, setEssentialCategories] = useState<string[]>([]);
    const [customCategory, setCustomCategory] = useState("");
    const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

    useEffect(() => {
        let cancelled = false;
        async function load() {
            try {
                const res = await fetch("/api/emergency-fund/config");
                const data = (await res.json()) as EfBurnConfigPayload;
                if (!cancelled && res.ok && data.ok && data.config) {
                    const cats = data.availableCategories ?? [];
                    setAvailableCategories(cats);
                    setDefaultOptions(cats);
                    setNormalizedCategories(data.config.normalizedCategories);
                    setEssentialCategories(data.config.essentialCategories);
                } else if (!cancelled) {
                    setFeedback({ kind: "error", text: data.error || "Failed to load burn rate category settings." });
                }
            } catch (e: unknown) {
                if (!cancelled) {
                    setFeedback({ kind: "error", text: e instanceof Error ? e.message : String(e) });
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        }
        void load();
        return () => {
            cancelled = true;
        };
    }, []);

    const normalizedKeySet = new Set(normalizedCategories.map(categoryKey));
    const essentialKeySet = new Set(essentialCategories.map(categoryKey));
    const defaultKeySet = new Set(defaultOptions.map(categoryKey));

    function toggleNormalized(category: string) {
        const key = categoryKey(category);
        setFeedback(null);
        if (normalizedKeySet.has(key)) {
            setNormalizedCategories((prev) => prev.filter((c) => categoryKey(c) !== key));
            setEssentialCategories((prev) => prev.filter((c) => categoryKey(c) !== key));
        } else {
            setNormalizedCategories((prev) => [...prev, category]);
        }
    }

    function toggleEssential(category: string) {
        const key = categoryKey(category);
        setFeedback(null);
        if (essentialKeySet.has(key)) {
            setEssentialCategories((prev) => prev.filter((c) => categoryKey(c) !== key));
        } else {
            setEssentialCategories((prev) => [...prev, category]);
            if (!normalizedKeySet.has(key)) {
                setNormalizedCategories((prev) => [...prev, category]);
            }
        }
    }

    function addCustomCategory() {
        const cleaned = normalizeCategory(customCategory);
        const key = categoryKey(cleaned);
        if (!cleaned) return;
        setFeedback(null);
        if (!availableCategories.some((c) => categoryKey(c) === key)) {
            setAvailableCategories((prev) => [...prev, cleaned]);
        }
        if (!normalizedKeySet.has(key)) {
            setNormalizedCategories((prev) => [...prev, cleaned]);
        }
        setCustomCategory("");
    }

    function removeCustomCategory(category: string) {
        const key = categoryKey(category);
        setFeedback(null);
        setAvailableCategories((prev) => prev.filter((c) => categoryKey(c) !== key));
        setNormalizedCategories((prev) => prev.filter((c) => categoryKey(c) !== key));
        setEssentialCategories((prev) => prev.filter((c) => categoryKey(c) !== key));
    }

    async function persist(
        body: { reset: true } | { normalizedCategories: string[]; essentialCategories: string[] },
    ) {
        setSaving(true);
        setFeedback(null);
        try {
            const res = await fetch("/api/emergency-fund/config", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            const data = (await res.json()) as EfBurnConfigPayload;
            if (!res.ok || !data.ok || !data.config) {
                setFeedback({ kind: "error", text: data.error || "Failed to save burn rate settings." });
                return;
            }
            if (data.availableCategories) setAvailableCategories(data.availableCategories);
            setNormalizedCategories(data.config.normalizedCategories);
            setEssentialCategories(data.config.essentialCategories);
            setFeedback({
                kind: "ok",
                text: "reset" in body ? "Reset to default categories." : "Burn rate categories saved.",
            });
            if (data.emergencyFund && onSaved) {
                onSaved(data.emergencyFund);
            }
        } catch (e: unknown) {
            setFeedback({ kind: "error", text: e instanceof Error ? e.message : String(e) });
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="space-y-3 pt-3 border-t border-white/5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                    <div className="text-xs font-medium text-slate-200">
                        Burn Rate Categories
                    </div>
                    <div className="text-[11px] text-slate-500">
                        Choose which spending categories count toward Normalized EF and Essential EF. Enabling Essential also enables Normalized.
                    </div>
                </div>
                <button
                    type="button"
                    disabled={loading || saving}
                    onClick={() => void persist({ reset: true })}
                    className="inline-flex items-center gap-1 self-start sm:self-auto rounded-md border border-white/10 bg-black/40 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/5 disabled:opacity-50"
                >
                    <RotateCcw className="h-3 w-3" />
                    Reset defaults
                </button>
            </div>

            {loading ? (
                <div className="text-xs text-slate-500 py-2">Loading category rules...</div>
            ) : (
                <>
                    <div className="rounded-lg border border-white/10 bg-black/30 divide-y divide-white/5 max-h-72 overflow-y-auto">
                        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-2 px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                            <span>Category</span>
                            <span className="w-20 text-center">Normalized</span>
                            <span className="w-20 text-center">Essential</span>
                        </div>
                        {availableCategories.map((category) => {
                            const key = categoryKey(category);
                            const inNorm = normalizedKeySet.has(key);
                            const inEss = essentialKeySet.has(key);
                            const isCustom = !defaultKeySet.has(key);
                            return (
                                <div
                                    key={key}
                                    className="grid grid-cols-[1fr_auto_auto] items-center gap-2 px-3 py-2 text-xs"
                                >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="truncate text-xs text-slate-200">{category}</span>
                                        {isCustom && (
                                            <button
                                                type="button"
                                                aria-label={`Remove custom category ${category}`}
                                                onClick={() => removeCustomCategory(category)}
                                                className="text-slate-500 hover:text-rose-400"
                                            >
                                                <X className="h-3.5 w-3.5" />
                                            </button>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        aria-pressed={inNorm}
                                        onClick={() => toggleNormalized(category)}
                                        className={`w-20 rounded-md border py-1 text-[10px] font-mono font-semibold transition-colors ${
                                            inNorm
                                                ? "border-orange-500/50 bg-orange-500/20 text-orange-300"
                                                : "border-white/10 bg-black/40 text-slate-500 hover:text-slate-300"
                                        }`}
                                    >
                                        {inNorm ? "ON" : "OFF"}
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={inEss}
                                        onClick={() => toggleEssential(category)}
                                        className={`w-20 rounded-md border py-1 text-[10px] font-mono font-semibold transition-colors ${
                                            inEss
                                                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-300"
                                                : "border-white/10 bg-black/40 text-slate-500 hover:text-slate-300"
                                        }`}
                                    >
                                        {inEss ? "ON" : "OFF"}
                                    </button>
                                </div>
                            );
                        })}
                    </div>

                    <div className="flex gap-2">
                        <Input
                            value={customCategory}
                            onChange={(e) => setCustomCategory(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                    e.preventDefault();
                                    addCustomCategory();
                                }
                            }}
                            placeholder="Add custom category (e.g. Pet Care)"
                            className="h-8 text-xs border-white/10 bg-black/40 text-slate-100"
                        />
                        <Button
                            type="button"
                            variant="outline"
                            onClick={addCustomCategory}
                            className="h-8 px-3 text-xs border-white/10 bg-black/40 text-slate-200 hover:bg-white/10"
                        >
                            <Plus className="h-3.5 w-3.5 mr-1" />
                            Add
                        </Button>
                        <Button
                            type="button"
                            disabled={saving}
                            onClick={() => void persist({ normalizedCategories, essentialCategories })}
                            className="h-8 px-3 text-xs bg-orange-500 hover:bg-orange-600 text-white"
                        >
                            {saving ? "Saving..." : "Save categories"}
                        </Button>
                    </div>

                    {feedback && (
                        <div className={`text-[11px] ${feedback.kind === "error" ? "text-rose-400" : "text-emerald-400"}`}>
                            {feedback.text}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
