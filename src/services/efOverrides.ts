import { prisma } from "../lib/prisma";
import { FALLBACK_CATEGORIES } from "../data/transactionOptions";

export type EfTxClassification =
    | "AUTO"
    | "INCLUDE_RECURRING"
    | "INCLUDE_VARIABLE"
    | "EXCLUDE_ONE_TIME"
    | "EXCLUDE_DEPOSIT"
    | "EXCLUDE_INVESTMENT"
    | "EXCLUDE_SELF_TRANSFER"
    | "NOT_DUPLICATE";

export type EfTxOverride = {
    classification: Exclude<EfTxClassification, "AUTO">;
    reason?: string;
    isEssential?: boolean;
    updatedAt: string;
};

export type EfSubscriptionPref = {
    includeInEf?: boolean;
    isEssential?: boolean;
    amountPolicy?: "LATEST" | "MEDIAN";
    updatedAt?: string;
};

export type EfBurnConfig = {
    normalizedCategories: string[];
    essentialCategories: string[];
    customized?: boolean;
    updatedAt?: string;
};

export const VALID_EF_CLASSIFICATIONS = new Set<EfTxClassification>([
    "AUTO",
    "INCLUDE_RECURRING",
    "INCLUDE_VARIABLE",
    "EXCLUDE_ONE_TIME",
    "EXCLUDE_DEPOSIT",
    "EXCLUDE_INVESTMENT",
    "EXCLUDE_SELF_TRANSFER",
    "NOT_DUPLICATE",
]);

export const DEFAULT_EXCLUDED_EF_CATEGORY_KEYS = new Set([
    "investment",
    "investments",
    "mutual fund",
    "mutual funds",
    "stocks",
    "sip",
    "nps",
    "salary",
]);

export const DEFAULT_NORMALIZED_EF_CATEGORIES: string[] = [
    "Food",
    "Groceries",
    "Shopping",
    "Transport",
    "Bills",
    "Rent",
    "Family Support",
    "Maid",
    "Healthcare",
    "Education",
    "Entertainment",
    "Subscription",
    "Travel",
    "Insurance",
    "Refund",
    "Miscellaneous",
];

export const DEFAULT_ESSENTIAL_EF_CATEGORIES: string[] = [
    "Rent",
    "Family Support",
    "Maid",
    "Groceries",
    "Bills",
    "Healthcare",
    "Insurance",
    "Education",
    "Refund",
];

const TX_OVERRIDES_KEY = "ef_tx_overrides";
const SUB_PREFS_KEY = "ef_sub_prefs";
const BURN_CONFIG_KEY = "ef_burn_config";

// shortcut: EF overrides and burn-category config live in AIMemory JSON blobs to avoid altering production tables before a coordinated DB migration.

async function readJsonMemory<T extends Record<string, unknown>>(key: string): Promise<T> {
    try {
        const model = (prisma as unknown as { aIMemory?: typeof prisma.aIMemory }).aIMemory;
        if (!model || typeof model.findFirst !== "function") return {} as T;
        const row = await model.findFirst({
            where: { key },
            orderBy: { updatedAt: "desc" },
            select: { value: true },
        });
        if (!row?.value) return {} as T;
        const parsed = JSON.parse(row.value) as unknown;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : ({} as T);
    } catch {
        return {} as T;
    }
}

async function writeJsonMemory<T extends Record<string, unknown>>(key: string, name: string, payload: T): Promise<void> {
    const model = (prisma as unknown as { aIMemory?: typeof prisma.aIMemory }).aIMemory;
    if (!model || typeof model.findFirst !== "function") return;
    const serialized = JSON.stringify(payload);
    const existing = await model.findFirst({
        where: { key },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
    });
    if (existing) {
        await model.update({
            where: { id: existing.id },
            data: { value: serialized, name },
        });
    } else {
        await model.create({
            data: {
                key,
                name,
                value: serialized,
                tags: JSON.stringify(["ef", "config"]),
            },
        });
    }
}

export async function getEfTxOverrides(): Promise<Record<string, EfTxOverride>> {
    return readJsonMemory<Record<string, EfTxOverride>>(TX_OVERRIDES_KEY);
}

export async function setEfTxOverride(
    txId: string,
    input: { classification?: string | null; reason?: string | null; isEssential?: boolean | null },
): Promise<Record<string, EfTxOverride>> {
    const overrides = await getEfTxOverrides();
    const rawClass = input.classification ? String(input.classification).trim().toUpperCase() : "AUTO";

    if (!rawClass || rawClass === "AUTO") {
        if (input.isEssential == null) {
            delete overrides[txId];
        } else {
            overrides[txId] = {
                classification: overrides[txId]?.classification ?? "INCLUDE_VARIABLE",
                reason: input.reason?.trim() || overrides[txId]?.reason,
                isEssential: Boolean(input.isEssential),
                updatedAt: new Date().toISOString(),
            };
        }
    } else if (VALID_EF_CLASSIFICATIONS.has(rawClass as EfTxClassification)) {
        overrides[txId] = {
            classification: rawClass as Exclude<EfTxClassification, "AUTO">,
            reason: input.reason?.trim() || undefined,
            isEssential: typeof input.isEssential === "boolean" ? input.isEssential : overrides[txId]?.isEssential,
            updatedAt: new Date().toISOString(),
        };
    }

    await writeJsonMemory(TX_OVERRIDES_KEY, "EF Transaction Overrides", overrides);
    return overrides;
}

export async function removeEfTxOverrides(txIds: string[]): Promise<void> {
    if (!txIds.length) return;
    try {
        const overrides = await getEfTxOverrides();
        let changed = false;
        for (const id of txIds) {
            if (id in overrides) {
                delete overrides[id];
                changed = true;
            }
        }
        if (changed) {
            await writeJsonMemory(TX_OVERRIDES_KEY, "EF Transaction Overrides", overrides);
        }
    } catch {
        // Non-critical cleanup
    }
}

export async function getEfSubPrefs(): Promise<Record<string, EfSubscriptionPref>> {
    return readJsonMemory<Record<string, EfSubscriptionPref>>(SUB_PREFS_KEY);
}

export async function setEfSubPref(
    subId: string,
    patch: { includeInEf?: boolean; isEssential?: boolean; amountPolicy?: "LATEST" | "MEDIAN" },
): Promise<Record<string, EfSubscriptionPref>> {
    const prefs = await getEfSubPrefs();
    const current = prefs[subId] ?? { updatedAt: new Date().toISOString() };
    prefs[subId] = {
        includeInEf: typeof patch.includeInEf === "boolean" ? patch.includeInEf : current.includeInEf,
        isEssential: typeof patch.isEssential === "boolean" ? patch.isEssential : current.isEssential,
        amountPolicy: patch.amountPolicy ?? current.amountPolicy,
        updatedAt: new Date().toISOString(),
    };
    await writeJsonMemory(SUB_PREFS_KEY, "EF Subscription Preferences", prefs);
    return prefs;
}

export function normalizeCategoryKey(value: string): string {
    return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeCategoryList(values: unknown): string[] {
    if (!Array.isArray(values)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of values) {
        if (typeof raw !== "string") continue;
        const cleaned = raw.trim().replace(/\s+/g, " ");
        const key = cleaned.toLowerCase();
        if (!cleaned || seen.has(key)) continue;
        seen.add(key);
        out.push(cleaned);
    }
    return out;
}

export function getDefaultEfBurnConfig(): EfBurnConfig {
    return {
        normalizedCategories: [...DEFAULT_NORMALIZED_EF_CATEGORIES],
        essentialCategories: [...DEFAULT_ESSENTIAL_EF_CATEGORIES],
        customized: false,
    };
}

export async function getEfBurnConfig(): Promise<EfBurnConfig> {
    const raw = await readJsonMemory<Partial<EfBurnConfig>>(BURN_CONFIG_KEY);
    if (!Array.isArray(raw.normalizedCategories) || !Array.isArray(raw.essentialCategories)) {
        return getDefaultEfBurnConfig();
    }
    const normalizedCategories = normalizeCategoryList(raw.normalizedCategories);
    const normalizedKeySet = new Set(normalizedCategories.map(normalizeCategoryKey));
    const essentialCategories = normalizeCategoryList(raw.essentialCategories).filter((c) =>
        normalizedKeySet.has(normalizeCategoryKey(c)),
    );
    return {
        normalizedCategories,
        essentialCategories,
        customized: raw.customized !== false,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
    };
}

export async function setEfBurnConfig(
    input: { reset: true } | { normalizedCategories: string[]; essentialCategories: string[] },
): Promise<EfBurnConfig> {
    if ("reset" in input) {
        const defaults: EfBurnConfig = {
            ...getDefaultEfBurnConfig(),
            customized: false,
            updatedAt: new Date().toISOString(),
        };
        await writeJsonMemory(BURN_CONFIG_KEY, "EF Burn Rate Category Config", defaults);
        return defaults;
    }

    const normalizedCategories = normalizeCategoryList(input.normalizedCategories);
    const rawEssential = normalizeCategoryList(input.essentialCategories);
    const normalizedKeySet = new Set(normalizedCategories.map(normalizeCategoryKey));
    // Any category included in essential EF must also be eligible in normalized EF.
    for (const c of rawEssential) {
        const key = normalizeCategoryKey(c);
        if (!normalizedKeySet.has(key)) {
            normalizedCategories.push(c);
            normalizedKeySet.add(key);
        }
    }
    const next: EfBurnConfig = {
        normalizedCategories,
        essentialCategories: rawEssential,
        customized: true,
        updatedAt: new Date().toISOString(),
    };
    await writeJsonMemory(BURN_CONFIG_KEY, "EF Burn Rate Category Config", next);
    return next;
}

export async function getAvailableEfCategories(config?: EfBurnConfig): Promise<string[]> {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (raw?: string | null) => {
        if (!raw) return;
        const cleaned = raw.trim().replace(/\s+/g, " ");
        const key = cleaned.toLowerCase();
        if (!cleaned || seen.has(key)) return;
        seen.add(key);
        out.push(cleaned);
    };

    for (const c of FALLBACK_CATEGORIES) add(c);
    if (config) {
        for (const c of config.normalizedCategories) add(c);
        for (const c of config.essentialCategories) add(c);
    }
    try {
        const rows = await prisma.category.findMany({ select: { name: true } });
        for (const row of rows) add(row.name);
    } catch {
        // Fall back to default + configured categories if DB query fails
    }
    return out;
}
