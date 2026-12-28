"use client";

import React, { useEffect, useId, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { NoriMood } from "@/src/services/advisorMascot";

export type NoriMascotProps = {
    size?: number;
    mood?: NoriMood;
    animate?: boolean;
    showShadow?: boolean;
    interactive?: boolean;
    className?: string;
    label?: string;
    onClick?: () => void;
};

const BODY_PATH =
    "M 50 30 C 57 30 61 19 68 21 C 74 23 73 35 76 41 C 82 50 82 67 73 75 C 66 81 58 82 50 82 C 42 82 34 81 27 75 C 18 67 18 50 24 41 C 27 35 26 23 32 21 C 39 19 43 30 50 30 Z";

const NORTH_STAR_PATH =
    "M 50 2 C 51 7.6 53.8 10.4 59.5 11.4 C 53.8 12.4 51 15.2 50 20.8 C 49 15.2 46.2 12.4 40.5 11.4 C 46.2 10.4 49 7.6 50 2 Z";

const MINI_SPARK_LEFT =
    "M 14 20 C 14.5 23 16 24.5 19 25 C 16 25.5 14.5 27 14 30 C 13.5 27 12 25.5 9 25 C 12 24.5 13.5 23 14 20 Z";

const MINI_SPARK_RIGHT =
    "M 86 17 C 86.5 20.5 88 22 91.5 22.5 C 88 23 86.5 24.5 86 28 C 85.5 24.5 84 23 80.5 22.5 C 84 22 85.5 20.5 86 17 Z";

const MOOD_PALETTES: Record<
    NoriMood,
    { c0: string; c1: string; c2: string; c3: string; halo: string; star0: string; star1: string }
> = {
    idle: { c0: "#93C5FD", c1: "#7C9BFF", c2: "#A78BFA", c3: "#E68FB8", halo: "#818CF8", star0: "#FEF08A", star1: "#FBBF24" },
    waving: { c0: "#7DD3FC", c1: "#60A5FA", c2: "#A78BFA", c3: "#F0ABFC", halo: "#38BDF8", star0: "#FEF08A", star1: "#F59E0B" },
    thinking: { c0: "#818CF8", c1: "#7C3AED", c2: "#A78BFA", c3: "#C084FC", halo: "#A78BFA", star0: "#DDD6FE", star1: "#60A5FA" },
    happy: { c0: "#93C5FD", c1: "#818CF8", c2: "#C084FC", c3: "#F9A8D4", halo: "#F472B6", star0: "#FEF08A", star1: "#FB7185" },
    celebrating: { c0: "#7DD3FC", c1: "#C084FC", c2: "#F472B6", c3: "#FDE047", halo: "#FBBF24", star0: "#FEF9C3", star1: "#F59E0B" },
    alert: { c0: "#FCD34D", c1: "#FB923C", c2: "#F87171", c3: "#FB7185", halo: "#F97316", star0: "#FED7AA", star1: "#EF4444" },
    curious: { c0: "#67E8F9", c1: "#38BDF8", c2: "#60A5FA", c3: "#818CF8", halo: "#22D3EE", star0: "#CCFBF1", star1: "#38BDF8" },
    sleepy: { c0: "#64748B", c1: "#6366F1", c2: "#4F46E5", c3: "#475569", halo: "#6366F1", star0: "#CBD5E1", star1: "#94A3B8" },
};

export default function NoriMascot({
    size = 48,
    mood = "idle",
    animate = true,
    showShadow = size >= 32,
    interactive = false,
    className,
    label = "Nori, your AI financial buddy",
    onClick,
}: NoriMascotProps) {
    const rawId = useId();
    const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
    const prefersReducedMotion = useReducedMotion();
    const shouldAnimate = animate && !prefersReducedMotion;
    const [blinking, setBlinking] = useState(false);
    const [pokeCount, setPokeCount] = useState(0);

    const canBlink =
        shouldAnimate &&
        size >= 24 &&
        (mood === "idle" || mood === "waving" || mood === "curious");

    useEffect(() => {
        if (!canBlink) return;
        let resetTimer: ReturnType<typeof setTimeout> | null = null;
        const interval = setInterval(() => {
            setBlinking(true);
            resetTimer = setTimeout(() => setBlinking(false), 150);
        }, 3800);
        return () => {
            clearInterval(interval);
            if (resetTimer) clearTimeout(resetTimer);
        };
    }, [canBlink]);

    const bodyY = !shouldAnimate
        ? 0
        : mood === "celebrating"
          ? [0, -5, 0, -3, 0]
          : mood === "happy"
            ? [0, -3.5, 0]
            : mood === "sleepy"
              ? [0, 1.5, 0]
              : [0, -2.5, 0];

    const bodyRotate = !shouldAnimate
        ? 0
        : mood === "curious"
          ? [0, -4, -4, 0]
          : mood === "waving"
            ? [0, -2.5, 2.5, 0]
            : mood === "thinking"
              ? [0, 2, -2, 0]
              : 0;

    const bodyDuration =
        mood === "celebrating" ? 1.15 : mood === "sleepy" ? 3.8 : 2.6;

    const blushOpacity =
        mood === "happy" || mood === "celebrating"
            ? 0.72
            : mood === "sleepy"
              ? 0.28
              : 0.48;

    const palette = MOOD_PALETTES[mood];
    const starStroke = mood === "alert" ? "#EA580C" : palette.star1;
    const showAccents = size >= 24;
    const showHalo = size >= 34;
    const isRightArmRaised = mood === "waving" || mood === "celebrating";
    const isLeftArmRaised = mood === "celebrating";

    const svgContent = (
        <svg
            width={size}
            height={size}
            viewBox="0 0 100 100"
            fill="none"
            aria-hidden={interactive || onClick ? true : undefined}
            role={interactive || onClick ? undefined : "img"}
            aria-label={interactive || onClick ? undefined : label}
            className={onClick || interactive ? "block overflow-visible" : `block overflow-visible ${className ?? ""}`}
        >
            <defs>
                <linearGradient id={`nori-body-${uid}`} x1="15%" y1="12%" x2="88%" y2="88%">
                    <stop offset="0%" stopColor={palette.c0} />
                    <stop offset="38%" stopColor={palette.c1} />
                    <stop offset="75%" stopColor={palette.c2} />
                    <stop offset="100%" stopColor={palette.c3} />
                </linearGradient>
                <linearGradient id={`nori-arm-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor={palette.c0} />
                    <stop offset="100%" stopColor={palette.c2} />
                </linearGradient>
                <linearGradient id={`nori-star-${uid}`} x1="20%" y1="0%" x2="80%" y2="100%">
                    <stop offset="0%" stopColor={palette.star0} />
                    <stop offset="100%" stopColor={palette.star1} />
                </linearGradient>
            </defs>

            {showHalo && (
                <motion.circle
                    cx="50"
                    cy="54"
                    r="42"
                    fill={palette.halo}
                    fillOpacity={mood === "celebrating" ? 0.2 : mood === "sleepy" ? 0.1 : 0.14}
                    animate={
                        shouldAnimate
                            ? { scale: mood === "celebrating" ? [0.95, 1.08, 0.95] : [0.96, 1.03, 0.96] }
                            : undefined
                    }
                    transition={{ duration: mood === "celebrating" ? 1.15 : 2.8, repeat: shouldAnimate ? Infinity : 0, ease: "easeInOut" }}
                    style={{ transformBox: "view-box", transformOrigin: "50px 54px" }}
                />
            )}

            {showShadow && (
                <motion.ellipse
                    cx="50"
                    cy="91"
                    rx="21"
                    ry="4"
                    fill="#0F172A"
                    initial={false}
                    animate={
                        shouldAnimate
                            ? {
                                  scaleX: mood === "celebrating" ? [1, 0.78, 1] : [1, 0.88, 1],
                                  opacity: mood === "celebrating" ? [0.28, 0.16, 0.28] : [0.28, 0.2, 0.28],
                              }
                            : { scaleX: 1, opacity: 0.26 }
                    }
                    transition={{
                        duration: bodyDuration,
                        repeat: shouldAnimate ? Infinity : 0,
                        ease: "easeInOut",
                    }}
                    style={{ transformBox: "view-box", transformOrigin: "50px 91px" }}
                />
            )}

            <motion.g
                key={pokeCount}
                initial={pokeCount > 0 && shouldAnimate ? { scale: 0.88, y: 3 } : false}
                animate={
                    shouldAnimate
                        ? { y: bodyY, rotate: bodyRotate, scale: 1 }
                        : { y: 0, rotate: 0, scale: 1 }
                }
                transition={
                    pokeCount > 0 && shouldAnimate
                        ? {
                              scale: { type: "spring", stiffness: 460, damping: 14 },
                              y: { duration: bodyDuration, repeat: Infinity, ease: "easeInOut" },
                              rotate: { duration: bodyDuration, repeat: Infinity, ease: "easeInOut" },
                          }
                        : {
                              duration: bodyDuration,
                              repeat: shouldAnimate ? Infinity : 0,
                              ease: "easeInOut",
                          }
                }
                style={{ transformBox: "view-box", transformOrigin: "50px 58px" }}
            >
                {/* Floating North Star crown */}
                <motion.g
                    animate={
                        shouldAnimate
                            ? mood === "thinking"
                                ? { rotate: [0, 22, -12, 0], scale: [1, 1.12, 0.96, 1], y: [0, -1.5, 0] }
                                : mood === "alert"
                                  ? { scale: [1, 1.2, 1], y: [0, -2, 0] }
                                  : { y: [0, -2, 0], scale: [1, 1.07, 1] }
                            : undefined
                    }
                    transition={{
                        duration: mood === "thinking" ? 1.8 : mood === "alert" ? 0.95 : 2.3,
                        repeat: shouldAnimate ? Infinity : 0,
                        ease: "easeInOut",
                    }}
                    style={{ transformBox: "view-box", transformOrigin: "50px 11.5px" }}
                >
                    <path
                        d={NORTH_STAR_PATH}
                        fill={`url(#nori-star-${uid})`}
                        stroke={starStroke}
                        strokeWidth="1.2"
                        strokeOpacity="0.45"
                    />
                </motion.g>

                {/* Left arm */}
                <motion.g
                    animate={
                        shouldAnimate && isLeftArmRaised
                            ? { rotate: [-28, -46, -28], y: [-6, -9, -6] }
                            : isLeftArmRaised
                              ? { rotate: -34, y: -7 }
                              : { rotate: 0, y: 0 }
                    }
                    transition={{ duration: 0.75, repeat: shouldAnimate && isLeftArmRaised ? Infinity : 0, ease: "easeInOut" }}
                    style={{ transformBox: "view-box", transformOrigin: "21px 58px" }}
                >
                    <ellipse
                        cx="16.5"
                        cy="60"
                        rx="5.6"
                        ry="8"
                        transform="rotate(24 16.5 60)"
                        fill={`url(#nori-arm-${uid})`}
                    />
                </motion.g>

                {/* Right arm (waves happily!) */}
                <motion.g
                    animate={
                        shouldAnimate && isRightArmRaised
                            ? mood === "waving"
                                ? { rotate: [38, 66, 28, 62, 38], y: [-7, -9, -7] }
                                : { rotate: [28, 46, 28], y: [-6, -9, -6] }
                            : isRightArmRaised
                              ? { rotate: mood === "waving" ? 48 : 34, y: -7 }
                              : { rotate: 0, y: 0 }
                    }
                    transition={{
                        duration: mood === "waving" ? 1.1 : 0.75,
                        repeat: shouldAnimate && isRightArmRaised ? Infinity : 0,
                        ease: "easeInOut",
                    }}
                    style={{ transformBox: "view-box", transformOrigin: "79px 58px" }}
                >
                    <ellipse
                        cx="83.5"
                        cy="60"
                        rx="5.6"
                        ry="8"
                        transform="rotate(-24 83.5 60)"
                        fill={`url(#nori-arm-${uid})`}
                    />
                </motion.g>

                {/* Main body + cute rounded ears */}
                <path
                    d={BODY_PATH}
                    fill={`url(#nori-body-${uid})`}
                    stroke="#FFFFFF"
                    strokeOpacity="0.48"
                    strokeWidth="1.6"
                />

                {/* Soft gloss highlight along upper left */}
                <path
                    d="M 29 37 C 31 30 35 28 38 31"
                    stroke="#FFFFFF"
                    strokeOpacity="0.48"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                />

                {/* Soft inner pearlescent face mask for crisp eye contrast */}
                <ellipse cx="50" cy="57" rx="22.5" ry="17" fill="#F8FAFF" fillOpacity="0.93" />

                {/* Rosy blush cheeks */}
                <ellipse cx="34.5" cy="63" rx="4.2" ry="2.3" fill="#FB7185" fillOpacity={blushOpacity} />
                <ellipse cx="65.5" cy="63" rx="4.2" ry="2.3" fill="#FB7185" fillOpacity={blushOpacity} />

                {/* Eyes */}
                {mood === "happy" || mood === "celebrating" ? (
                    <>
                        <path
                            d="M 36.5 55.8 Q 41 49.5 45.5 55.8"
                            stroke="#1E1B4B"
                            strokeWidth="3.2"
                            strokeLinecap="round"
                        />
                        <path
                            d="M 54.5 55.8 Q 59 49.5 63.5 55.8"
                            stroke="#1E1B4B"
                            strokeWidth="3.2"
                            strokeLinecap="round"
                        />
                    </>
                ) : mood === "sleepy" ? (
                    <>
                        <path
                            d="M 36.8 54.8 Q 41 58.2 45.2 54.8"
                            stroke="#1E1B4B"
                            strokeWidth="2.6"
                            strokeLinecap="round"
                        />
                        <path
                            d="M 54.8 54.8 Q 59 58.2 63.2 54.8"
                            stroke="#1E1B4B"
                            strokeWidth="2.6"
                            strokeLinecap="round"
                        />
                    </>
                ) : blinking ? (
                    <>
                        <path d="M 37 54.5 L 45 54.5" stroke="#1E1B4B" strokeWidth="2.8" strokeLinecap="round" />
                        <path d="M 55 54.5 L 63 54.5" stroke="#1E1B4B" strokeWidth="2.8" strokeLinecap="round" />
                    </>
                ) : (
                    <>
                        <ellipse
                            cx={mood === "thinking" ? 42.4 : 41}
                            cy={mood === "thinking" ? 52.8 : 54}
                            rx={mood === "alert" ? 4.6 : 4.2}
                            ry={mood === "curious" ? 5.6 : mood === "alert" ? 4.8 : 5.1}
                            fill="#1E1B4B"
                        />
                        <ellipse
                            cx={mood === "thinking" ? 60.4 : 59}
                            cy={mood === "thinking" ? 52.8 : 54}
                            rx={mood === "alert" ? 4.6 : 4.2}
                            ry={mood === "curious" ? 5.6 : mood === "alert" ? 4.8 : 5.1}
                            fill="#1E1B4B"
                        />
                        {/* Glossy catchlights */}
                        <circle
                            cx={mood === "thinking" ? 41.3 : 39.6}
                            cy={mood === "thinking" ? 51 : 52.1}
                            r="1.65"
                            fill="#FFFFFF"
                        />
                        <circle
                            cx={mood === "thinking" ? 59.3 : 57.6}
                            cy={mood === "thinking" ? 51 : 52.1}
                            r="1.65"
                            fill="#FFFFFF"
                        />
                        <circle
                            cx={mood === "thinking" ? 43.7 : 42.3}
                            cy={mood === "thinking" ? 54.6 : 55.8}
                            r="0.72"
                            fill="#FFFFFF"
                            fillOpacity="0.8"
                        />
                        <circle
                            cx={mood === "thinking" ? 61.7 : 60.3}
                            cy={mood === "thinking" ? 54.6 : 55.8}
                            r="0.72"
                            fill="#FFFFFF"
                            fillOpacity="0.8"
                        />
                    </>
                )}

                {/* Alert brows */}
                {mood === "alert" && (
                    <>
                        <path d="M 36.5 47.2 Q 40.5 44.8 44 46.5" stroke="#1E1B4B" strokeWidth="1.9" strokeLinecap="round" />
                        <path d="M 63.5 47.2 Q 59.5 44.8 56 46.5" stroke="#1E1B4B" strokeWidth="1.9" strokeLinecap="round" />
                    </>
                )}

                {/* Mouth */}
                {mood === "happy" || mood === "celebrating" ? (
                    <path
                        d="M 45.2 61.2 Q 50 68.2 54.8 61.2 Z"
                        fill="#E11D48"
                        stroke="#1E1B4B"
                        strokeWidth="1.6"
                        strokeLinejoin="round"
                    />
                ) : mood === "thinking" ? (
                    <path d="M 47.5 63 Q 50 62 52.6 63.4" stroke="#1E1B4B" strokeWidth="2.1" strokeLinecap="round" />
                ) : mood === "curious" ? (
                    <ellipse cx="50" cy="63.3" rx="2.1" ry="2.6" fill="#1E1B4B" />
                ) : mood === "alert" ? (
                    <ellipse cx="50" cy="63.6" rx="2.4" ry="2.9" fill="#1E1B4B" />
                ) : mood === "sleepy" ? (
                    <path d="M 48 62.6 Q 50 64.2 52 62.6" stroke="#1E1B4B" strokeWidth="2" strokeLinecap="round" />
                ) : (
                    <path d="M 46.2 61.4 Q 50 65.4 53.8 61.4" stroke="#1E1B4B" strokeWidth="2.3" strokeLinecap="round" />
                )}
            </motion.g>

            {/* Ambient mood accents (visible from 24px+ so moods read clearly at a glance) */}
            {showAccents && (mood === "happy" || mood === "celebrating" || mood === "waving") && (
                <>
                    <motion.path
                        d={MINI_SPARK_RIGHT}
                        fill="#FDE047"
                        animate={shouldAnimate ? { scale: [0.85, 1.3, 0.85], opacity: [0.75, 1, 0.75] } : undefined}
                        transition={{ duration: 1.3, repeat: shouldAnimate ? Infinity : 0, ease: "easeInOut" }}
                        style={{ transformBox: "view-box", transformOrigin: "86px 22.5px" }}
                    />
                    {mood === "celebrating" && (
                        <>
                            <motion.path
                                d={MINI_SPARK_LEFT}
                                fill="#F9A8D4"
                                animate={shouldAnimate ? { scale: [0.85, 1.35, 0.85], opacity: [0.75, 1, 0.75] } : undefined}
                                transition={{ duration: 1.1, delay: 0.2, repeat: shouldAnimate ? Infinity : 0, ease: "easeInOut" }}
                                style={{ transformBox: "view-box", transformOrigin: "14px 25px" }}
                            />
                            <motion.circle
                                cx="20"
                                cy="13"
                                r="3.2"
                                fill="#34D399"
                                animate={shouldAnimate ? { y: [0, -5, 0], opacity: [0.5, 1, 0.5] } : undefined}
                                transition={{ duration: 1.0, repeat: shouldAnimate ? Infinity : 0 }}
                            />
                            <motion.circle
                                cx="80"
                                cy="11"
                                r="3"
                                fill="#60A5FA"
                                animate={shouldAnimate ? { y: [0, -5, 0], opacity: [0.5, 1, 0.5] } : undefined}
                                transition={{ duration: 1.0, delay: 0.35, repeat: shouldAnimate ? Infinity : 0 }}
                            />
                        </>
                    )}
                </>
            )}

            {showAccents && mood === "thinking" && (
                <>
                    <motion.circle
                        cx="79"
                        cy="28"
                        r="2.6"
                        fill="#C4B5FD"
                        animate={shouldAnimate ? { opacity: [0.35, 1, 0.35], y: [0, -2, 0] } : undefined}
                        transition={{ duration: 1.2, repeat: shouldAnimate ? Infinity : 0 }}
                    />
                    <motion.circle
                        cx="86"
                        cy="20"
                        r="3.8"
                        fill="#93C5FD"
                        animate={shouldAnimate ? { opacity: [0.35, 1, 0.35], y: [0, -3, 0] } : undefined}
                        transition={{ duration: 1.2, delay: 0.28, repeat: shouldAnimate ? Infinity : 0 }}
                    />
                    <motion.circle
                        cx="93"
                        cy="11"
                        r="4.6"
                        fill="#DDD6FE"
                        animate={shouldAnimate ? { opacity: [0.35, 1, 0.35], y: [0, -3, 0] } : undefined}
                        transition={{ duration: 1.2, delay: 0.56, repeat: shouldAnimate ? Infinity : 0 }}
                    />
                </>
            )}

            {showAccents && mood === "curious" && (
                <motion.text
                    x="77"
                    y="27"
                    fill="#22D3EE"
                    fontSize="24"
                    fontWeight="800"
                    stroke="#0F172A"
                    strokeWidth="0.6"
                    animate={shouldAnimate ? { y: [0, -3, 0], rotate: [-6, 6, -6] } : undefined}
                    transition={{ duration: 1.6, repeat: shouldAnimate ? Infinity : 0, ease: "easeInOut" }}
                    style={{ transformBox: "view-box", transformOrigin: "84px 20px" }}
                >
                    ?
                </motion.text>
            )}

            {showAccents && mood === "alert" && (
                <motion.g
                    animate={shouldAnimate ? { scale: [0.95, 1.18, 0.95] } : undefined}
                    transition={{ duration: 0.85, repeat: shouldAnimate ? Infinity : 0, ease: "easeInOut" }}
                    style={{ transformBox: "view-box", transformOrigin: "84px 20px" }}
                >
                    <circle cx="84" cy="20" r="10.5" fill="#EF4444" stroke="#FEF2F2" strokeWidth="1.5" />
                    <text x="84" y="25.5" textAnchor="middle" fill="#FFFFFF" fontSize="16" fontWeight="800">
                        !
                    </text>
                </motion.g>
            )}

            {showAccents && mood === "sleepy" && (
                <>
                    <motion.text
                        x="71"
                        y="30"
                        fill="#C7D2FE"
                        fontSize="15"
                        fontWeight="800"
                        animate={shouldAnimate ? { opacity: [0.35, 1, 0.35], y: [0, -4, 0] } : undefined}
                        transition={{ duration: 2.2, repeat: shouldAnimate ? Infinity : 0, ease: "easeInOut" }}
                    >
                        z
                    </motion.text>
                    <motion.text
                        x="81"
                        y="20"
                        fill="#A5B4FC"
                        fontSize="20"
                        fontWeight="800"
                        animate={shouldAnimate ? { opacity: [0.35, 1, 0.35], y: [0, -5, 0] } : undefined}
                        transition={{ duration: 2.2, delay: 0.6, repeat: shouldAnimate ? Infinity : 0, ease: "easeInOut" }}
                    >
                        Z
                    </motion.text>
                </>
            )}
        </svg>
    );

    if (onClick || interactive) {
        return (
            <button
                type="button"
                aria-label={label}
                onClick={() => {
                    setPokeCount((n) => n + 1);
                    onClick?.();
                }}
                className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70 ${className ?? ""}`}
            >
                {svgContent}
            </button>
        );
    }

    return svgContent;
}
