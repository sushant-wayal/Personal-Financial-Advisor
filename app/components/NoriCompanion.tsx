"use client";

import React, { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Minus, Sparkles } from "lucide-react";
import NoriMascot from "./NoriMascot";
import {
    MASCOT_NAME,
    getNoriGreeting,
    getNoriMoodLabel,
    getNoriRouteQuips,
    getNoriTimeMood,
    pickNextQuip,
} from "@/src/services/advisorMascot";

const emptySubscribe = () => () => {};

export default function NoriCompanion() {
    const pathname = usePathname();
    const [open, setOpen] = useState(false);
    const [tucked, setTucked] = useState(false);
    const [quipCursor, setQuipCursor] = useState(0);

    const isAdvisorPage = pathname === "/advisor";
    const quips = useMemo(() => getNoriRouteQuips(pathname || "/"), [pathname]);
    // Hydration-safe local hour (SSR uses neutral afternoon hour 14).
    const hour = useSyncExternalStore(
        emptySubscribe,
        () => new Date().getHours(),
        () => 14,
    );
    const { quip } = pickNextQuip(quips, quipCursor);
    const restingMood = getNoriTimeMood(hour);

    // Hide the floating widget on /advisor where the full interactive Nori already lives.
    if (isAdvisorPage) return null;

    if (tucked) {
        return (
            <button
                type="button"
                onClick={() => setTucked(false)}
                aria-label={`Wake up ${MASCOT_NAME}`}
                className="fixed bottom-24 right-3 z-30 flex items-center gap-1 rounded-full border border-indigo-400/30 bg-card/90 px-2 py-1 text-[11px] font-medium text-foreground shadow-lg backdrop-blur-md transition hover:border-indigo-400/60 lg:bottom-6 lg:right-5"
            >
                <NoriMascot size={36} mood="sleepy" showShadow={false} />
                <span className="hidden sm:inline">{MASCOT_NAME}</span>
            </button>
        );
    }

    return (
        <div className="fixed bottom-24 right-4 z-30 flex flex-col items-end gap-2 lg:bottom-6 lg:right-6">
            <AnimatePresence>
                {open && (
                    <motion.div
                        key="nori-bubble"
                        initial={{ opacity: 0, y: 10, scale: 0.94 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.94 }}
                        transition={{ duration: 0.18, ease: "easeOut" }}
                        role="dialog"
                        aria-label={`${MASCOT_NAME} quick tip`}
                        className="w-64 rounded-2xl border border-indigo-400/30 bg-card/95 p-3.5 shadow-2xl backdrop-blur-md"
                    >
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-indigo-400">
                                    {MASCOT_NAME}
                                </div>
                                <p className="text-[11px] text-muted-foreground">{getNoriGreeting(hour)}</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setOpen(false);
                                    setTucked(true);
                                }}
                                aria-label={`Tuck ${MASCOT_NAME} away`}
                                title="Tuck away"
                                className="rounded-lg p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                            >
                                <Minus className="h-3.5 w-3.5" />
                            </button>
                        </div>

                        <p className="mt-2 text-xs leading-relaxed text-foreground">{quip.text}</p>

                        <div className="mt-3 flex items-center justify-between gap-2">
                            <button
                                type="button"
                                onClick={() => setQuipCursor((i) => i + 1)}
                                className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/60 px-2 py-1 text-[11px] font-medium text-muted-foreground transition hover:text-foreground"
                            >
                                <Sparkles className="h-3 w-3 text-amber-400" />
                                Next tip
                            </button>
                            <Link
                                href="/advisor"
                                onClick={() => setOpen(false)}
                                className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:brightness-110"
                            >
                                Chat
                                <ArrowRight className="h-3 w-3" />
                            </Link>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            <div className="relative">
                <span className="pointer-events-none absolute -top-2 right-0 z-10 rounded-full border border-indigo-300/40 bg-card/95 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-indigo-300 shadow">
                    {open ? getNoriMoodLabel(quip.mood) : "Ask"}
                </span>
                <div className="rounded-full border border-indigo-400/35 bg-card/90 p-1.5 shadow-[0_12px_32px_rgba(99,102,241,0.3)] backdrop-blur-md transition hover:scale-105 hover:border-indigo-400/70">
                    <NoriMascot
                        size={72}
                        mood={open ? quip.mood : restingMood}
                        label={open ? `Tap ${MASCOT_NAME} for another tip` : `Say hi to ${MASCOT_NAME}`}
                        onClick={() => {
                            if (open) {
                                setQuipCursor((i) => i + 1);
                            } else {
                                setOpen(true);
                            }
                        }}
                    />
                </div>
            </div>
        </div>
    );
}
