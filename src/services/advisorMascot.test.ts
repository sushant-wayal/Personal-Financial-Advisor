import { describe, expect, it } from "vitest";
import {
    getNoriGreeting,
    getNoriMoodLabel,
    getNoriRouteQuips,
    getNoriStatusMood,
    getNoriTimeMood,
    pickNextQuip,
    resolveNoriChatMood,
} from "./advisorMascot";

describe("advisorMascot", () => {
    it("returns sleepy mood late at night and waving in the morning", () => {
        expect(getNoriTimeMood(2)).toBe("sleepy");
        expect(getNoriTimeMood(23)).toBe("sleepy");
        expect(getNoriTimeMood(9)).toBe("waving");
        expect(getNoriTimeMood(15)).toBe("idle");
    });

    it("returns time-appropriate greetings", () => {
        expect(getNoriGreeting(1)).toContain("Late-night");
        expect(getNoriGreeting(8)).toContain("morning");
        expect(getNoriGreeting(14)).toContain("Hey");
        expect(getNoriGreeting(19)).toContain("evening");
    });

    it("matches exact routes, nested prefixes, and falls back safely", () => {
        expect(getNoriRouteQuips("/goals")[0].text).toContain("Goals");
        expect(getNoriRouteQuips("/goals/123")).toEqual(getNoriRouteQuips("/goals"));
        expect(getNoriRouteQuips("/unknown-page").length).toBeGreaterThan(0);
    });

    it("cycles quips safely including negative and out-of-range indices", () => {
        const quips = getNoriRouteQuips("/");
        const first = pickNextQuip(quips, 0);
        expect(first.quip).toEqual(quips[0]);
        expect(first.nextIndex).toBe(1 % quips.length);

        const wrapped = pickNextQuip(quips, quips.length);
        expect(wrapped.quip).toEqual(quips[0]);

        const negative = pickNextQuip(quips, -1);
        expect(negative.quip).toEqual(quips[quips.length - 1]);

        const empty = pickNextQuip([], 5);
        expect(empty.nextIndex).toBe(0);
        expect(empty.quip.text.length).toBeGreaterThan(0);
    });

    it("maps advisor status phases and errors to moods", () => {
        expect(getNoriStatusMood("thinking")).toBe("thinking");
        expect(getNoriStatusMood("querying")).toBe("thinking");
        expect(getNoriStatusMood("processing")).toBe("thinking");
        expect(getNoriStatusMood("done")).toBe("celebrating");
        expect(getNoriStatusMood("thinking", true)).toBe("alert");
        expect(getNoriStatusMood(null)).toBe("idle");
    });

    it("resolves chat moods across celebrating, curious, sleepy, alert, and poked states", () => {
        const base = {
            loading: false,
            phase: null,
            celebrating: false,
            hasError: false,
            isTyping: false,
            isSleepy: false,
            hasThreads: false,
            pokedMood: null,
            hour: 14,
        };
        expect(resolveNoriChatMood(base)).toBe("waving");
        expect(resolveNoriChatMood({ ...base, hour: 1 })).toBe("sleepy");
        expect(resolveNoriChatMood({ ...base, isSleepy: true })).toBe("sleepy");
        expect(resolveNoriChatMood({ ...base, isTyping: true, isSleepy: true })).toBe("curious");
        expect(resolveNoriChatMood({ ...base, loading: true, phase: "querying" })).toBe("thinking");
        expect(resolveNoriChatMood({ ...base, celebrating: true, hasThreads: true })).toBe("celebrating");
        expect(resolveNoriChatMood({ ...base, hasError: true, isTyping: true })).toBe("alert");
        expect(resolveNoriChatMood({ ...base, hasThreads: true })).toBe("happy");
        expect(resolveNoriChatMood({ ...base, pokedMood: "curious" })).toBe("curious");
        expect(getNoriMoodLabel("celebrating")).toBe("Celebrating!");
    });
});
