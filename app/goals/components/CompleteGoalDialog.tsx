"use client";

import React, { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/src/services/shared/formatting";
import type { Goal } from "@/src/types/goal";

type CompleteGoalDialogProps = {
    goal: Goal | null;
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    onConfirm: (goalId: string, notes?: string) => void;
    isPending: boolean;
};

export function CompleteGoalDialog({
    goal,
    isOpen,
    onOpenChange,
    onConfirm,
    isPending,
}: CompleteGoalDialogProps) {
    const [notes, setNotes] = useState(goal?.notes ?? "");

    if (!goal) return null;

    const currency = goal.currency || "INR";
    const spent = Math.max(0, goal.spentAmount || 0);
    const variance = goal.targetAmount - spent;
    const isUnderBudget = variance >= 0;

    return (
        <Dialog open={isOpen} onOpenChange={onOpenChange}>
            <DialogContent className="rounded-2xl p-4 sm:max-w-lg sm:p-6">
                <DialogHeader className="space-y-2">
                    <DialogTitle className="flex items-center gap-2">
                        <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                        Complete &ldquo;{goal.title}&rdquo;?
                    </DialogTitle>
                    <DialogDescription>
                        Review the final spend before closing this goal. You can reopen it anytime.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-2">
                    <div className="grid grid-cols-3 gap-3 rounded-xl border border-white/10 bg-black/20 p-3 text-xs">
                        <div>
                            <div className="text-slate-400">Target</div>
                            <div className="mt-1 text-sm font-semibold text-white">
                                {formatCurrency(goal.targetAmount, currency)}
                            </div>
                        </div>
                        <div>
                            <div className="text-slate-400">Actual Spent</div>
                            <div className="mt-1 text-sm font-semibold text-amber-300">
                                {formatCurrency(spent, currency)}
                            </div>
                        </div>
                        <div>
                            <div className="text-slate-400">{isUnderBudget ? "Under Budget" : "Over Budget"}</div>
                            <div className={`mt-1 text-sm font-semibold ${isUnderBudget ? "text-emerald-400" : "text-rose-400"}`}>
                                {formatCurrency(Math.abs(variance), currency)}
                            </div>
                        </div>
                    </div>

                    <p className="rounded-lg border border-dashed border-white/10 bg-slate-900/40 px-3 py-2 text-xs text-slate-400">
                        Your bank balance will not change (tagged expenses are already recorded). Linked transactions stay preserved and excluded from your Emergency Fund burn rate.
                    </p>

                    <div className="space-y-2">
                        <Label htmlFor="complete-goal-notes">Closing note (optional)</Label>
                        <Input
                            id="complete-goal-notes"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder="Trip wrapped up!"
                        />
                    </div>
                </div>

                <DialogFooter className="pt-2">
                    <Button type="button" variant="ghost" className="rounded-lg" onClick={() => onOpenChange(false)}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        disabled={isPending}
                        onClick={() => onConfirm(goal.id, notes)}
                        className="rounded-lg bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                    >
                        {isPending ? "Completing..." : "Mark as Completed"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
