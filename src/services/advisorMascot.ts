export const MASCOT_NAME = "Nori";

export type NoriMood =
    | "idle"
    | "waving"
    | "thinking"
    | "happy"
    | "celebrating"
    | "alert"
    | "curious"
    | "sleepy";

export type NoriQuip = {
    text: string;
    mood: NoriMood;
};

const ROUTE_QUIPS: Readonly<Record<string, readonly NoriQuip[]>> = {
    "/": [
        { text: "Peeked at your numbers—want a quick game plan?", mood: "waving" },
        { text: "Small steady steps beat big panic cuts.", mood: "happy" },
        { text: "Tap me whenever you want a sanity check!", mood: "curious" },
    ],
    "/budgets": [
        { text: "Need help trimming a noisy category without pain?", mood: "curious" },
        { text: "Guardrails keep fun money guilt-free!", mood: "happy" },
        { text: "Ask me where your buffer is tightest.", mood: "thinking" },
    ],
    "/transactions": [
        { text: "Spot a mystery merchant? I can track it down.", mood: "curious" },
        { text: "Every logged rupee sharpens your forecast.", mood: "happy" },
        { text: "Tell me to categorize or review any spend!", mood: "waving" },
    ],
    "/goals": [
        { text: "Goals love tiny regular nudges—let's check ETAs!", mood: "celebrating" },
        { text: "Wondering if two goals clash? Let's test tradeoffs.", mood: "thinking" },
        { text: "Already spent counts too—no double penalties here.", mood: "happy" },
    ],
    "/investments": [
        { text: "Steady cycles build quiet confidence.", mood: "happy" },
        { text: "Want to double-check your reserve before investing?", mood: "curious" },
        { text: "Ask me to explain this month's split in plain words.", mood: "thinking" },
    ],
    "/stock-intelligence": [
        { text: "Deep breath—process beats hype every single time.", mood: "thinking" },
        { text: "Check position sizing before jumping into any idea.", mood: "alert" },
        { text: "Need a calm second opinion on your cash cushion?", mood: "curious" },
    ],
    "/ipo-intelligence": [
        { text: "Risk first, listing excitement second!", mood: "alert" },
        { text: "Want to see how much cash stays free after applying?", mood: "thinking" },
        { text: "No FOMO—good discipline wins long term.", mood: "happy" },
    ],
    "/insights": [
        { text: "Fresh clues from your spending patterns right here!", mood: "celebrating" },
        { text: "Ask me to turn any insight into one next step.", mood: "waving" },
    ],
    "/settings": [
        { text: "Keep your profile sharp and my tips stay spot-on!", mood: "happy" },
        { text: "Adjust safety months anytime—I'll re-plan with you.", mood: "waving" },
    ],
    "/advisor": [
        { text: "Poke me anytime! Or ask me a tough money question.", mood: "waving" },
        { text: "I'll ask before changing anything in your ledger.", mood: "happy" },
        { text: "Try: 'Can I safely spend on a weekend trip?'", mood: "curious" },
    ],
};

const FALLBACK_QUIPS: readonly NoriQuip[] = [
    { text: "I'm Nori, your North Star money buddy!", mood: "waving" },
    { text: "Ask before you buy—I'll check the ripple effect.", mood: "curious" },
    { text: "Clear plans feel lighter than guesswork.", mood: "happy" },
];

export function getNoriTimeMood(hour: number): NoriMood {
    if (hour >= 23 || hour < 5) return "sleepy";
    if (hour >= 5 && hour < 12) return "waving";
    return "idle";
}

export function getNoriGreeting(hour: number): string {
    if (hour >= 23 || hour < 5) return "Late-night money check? I'm up with you.";
    if (hour >= 5 && hour < 12) return "Good morning! I'm Nori.";
    if (hour >= 12 && hour < 17) return "Hey there! I'm Nori.";
    return "Good evening! I'm Nori.";
}

export function getNoriRouteQuips(pathname: string): readonly NoriQuip[] {
    if (ROUTE_QUIPS[pathname]) return ROUTE_QUIPS[pathname];
    const match = Object.keys(ROUTE_QUIPS).find(
        (key) => key !== "/" && pathname.startsWith(key),
    );
    return match ? ROUTE_QUIPS[match] : FALLBACK_QUIPS;
}

export function pickNextQuip(quips: readonly NoriQuip[], currentIndex: number): {
    quip: NoriQuip;
    nextIndex: number;
} {
    if (!quips.length) {
        return { quip: FALLBACK_QUIPS[0], nextIndex: 0 };
    }
    const safeIndex = ((currentIndex % quips.length) + quips.length) % quips.length;
    return {
        quip: quips[safeIndex],
        nextIndex: (safeIndex + 1) % quips.length,
    };
}

export function getNoriStatusMood(
    phase?: string | null,
    hasError = false,
): NoriMood {
    if (hasError) return "alert";
    if (phase === "done") return "celebrating";
    if (phase === "thinking" || phase === "querying" || phase === "processing") {
        return "thinking";
    }
    return "idle";
}
