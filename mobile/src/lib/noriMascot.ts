// Mirrors src/services/advisorMascot.ts because Metro does not resolve files outside mobile/.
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

export const NORI_CHAT_QUIPS: readonly NoriQuip[] = [
  { text: "Poke me anytime—or ask me a tough money question!", mood: "waving" },
  { text: "I always ask before changing anything in your ledger.", mood: "happy" },
  { text: "Try: 'Can I safely buy something big this month?'", mood: "curious" },
  { text: "Small steady savings beat last-minute stress.", mood: "celebrating" },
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

export function pickNextQuip(quips: readonly NoriQuip[], currentIndex: number): {
  quip: NoriQuip;
  nextIndex: number;
} {
  if (!quips.length) {
    return { quip: NORI_CHAT_QUIPS[0], nextIndex: 0 };
  }
  const safeIndex = ((currentIndex % quips.length) + quips.length) % quips.length;
  return {
    quip: quips[safeIndex],
    nextIndex: (safeIndex + 1) % quips.length,
  };
}

export function getNoriStatusMood(phase?: string | null, hasError = false): NoriMood {
  if (hasError) return "alert";
  if (phase === "done") return "celebrating";
  if (phase === "thinking" || phase === "querying" || phase === "processing") {
    return "thinking";
  }
  return "idle";
}
