// Mirrors src/services/advisorMascot.ts because Metro does not resolve files outside mobile/.
export const MASCOT_NAME = "Nori";
export const NORI_CELEBRATE_MS = 3500;
export const NORI_IDLE_SLEEP_MS = 25000;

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
  { text: "Poke me anytime! I love showing off my moods.", mood: "waving" },
  { text: "Ooh, thinking of asking about a big purchase?", mood: "curious" },
  { text: "Every smart check-in is worth a little dance!", mood: "celebrating" },
  { text: "I can crunch your cashflow, goals, and runway.", mood: "thinking" },
  { text: "Taking a tiny power nap... wake me with a question!", mood: "sleepy" },
  { text: "Heads up: I always ask before editing your ledger.", mood: "alert" },
  { text: "Happy to keep your money plan calm and steady.", mood: "happy" },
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

export function getNoriMoodLabel(mood: NoriMood): string {
  switch (mood) {
    case "waving":
      return "Waving";
    case "thinking":
      return "Thinking";
    case "happy":
      return "Happy";
    case "celebrating":
      return "Celebrating!";
    case "alert":
      return "Alert";
    case "curious":
      return "Curious";
    case "sleepy":
      return "Sleepy";
    default:
      return "Ready";
  }
}

export function getNoriStatusMood(phase?: string | null, hasError = false): NoriMood {
  if (hasError) return "alert";
  if (phase === "done") return "celebrating";
  if (phase === "thinking" || phase === "querying" || phase === "processing") {
    return "thinking";
  }
  return "idle";
}

export type NoriChatMoodInput = {
  loading: boolean;
  phase?: string | null;
  celebrating: boolean;
  hasError: boolean;
  isTyping: boolean;
  isSleepy: boolean;
  hasThreads: boolean;
  pokedMood?: NoriMood | null;
  hour: number;
};

export function resolveNoriChatMood(input: NoriChatMoodInput): NoriMood {
  if (input.loading) return getNoriStatusMood(input.phase ?? "thinking");
  if (input.celebrating) return "celebrating";
  if (input.hasError) return "alert";
  if (input.isTyping) return "curious";
  if (input.pokedMood) return input.pokedMood;
  if (input.isSleepy) return "sleepy";
  if (input.hasThreads) return "happy";
  const timeMood = getNoriTimeMood(input.hour);
  return timeMood === "sleepy" ? "sleepy" : "waving";
}
