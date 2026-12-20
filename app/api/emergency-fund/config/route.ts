import { NextResponse } from "next/server";
import { getEmergencyFundStatus } from "../../../../src/services/emergencyFund";
import {
    DEFAULT_EXCLUDED_EF_CATEGORY_KEYS,
    getAvailableEfCategories,
    getDefaultEfBurnConfig,
    getEfBurnConfig,
    normalizeCategoryKey,
    setEfBurnConfig,
} from "../../../../src/services/efOverrides";

export const dynamic = "force-dynamic";

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * When using defaults (not yet customized), reflect any custom DB category that is
 * currently included by the engine so the UI toggles match live calculations.
 */
function hydrateDefaultConfig(
    config: Awaited<ReturnType<typeof getEfBurnConfig>>,
    availableCategories: string[],
) {
    if (config.customized) return config;
    const normSet = new Set(config.normalizedCategories.map(normalizeCategoryKey));
    const normalizedCategories = [...config.normalizedCategories];
    for (const cat of availableCategories) {
        const key = normalizeCategoryKey(cat);
        if (!normSet.has(key) && !DEFAULT_EXCLUDED_EF_CATEGORY_KEYS.has(key)) {
            normalizedCategories.push(cat);
            normSet.add(key);
        }
    }
    return { ...config, normalizedCategories };
}

export async function GET() {
    try {
        const rawConfig = await getEfBurnConfig();
        const availableCategories = await getAvailableEfCategories(rawConfig);
        const config = hydrateDefaultConfig(rawConfig, availableCategories);
        return NextResponse.json({
            ok: true,
            config,
            availableCategories,
            defaults: getDefaultEfBurnConfig(),
        });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

export async function PUT(req: Request) {
    try {
        const body = (await req.json()) as {
            reset?: boolean;
            normalizedCategories?: unknown;
            essentialCategories?: unknown;
        };

        let rawConfig;
        if (body.reset === true) {
            rawConfig = await setEfBurnConfig({ reset: true });
        } else {
            if (!isStringArray(body.normalizedCategories) || !isStringArray(body.essentialCategories)) {
                return NextResponse.json(
                    { error: "normalizedCategories and essentialCategories must be arrays of strings" },
                    { status: 400 },
                );
            }
            rawConfig = await setEfBurnConfig({
                normalizedCategories: body.normalizedCategories,
                essentialCategories: body.essentialCategories,
            });
        }

        const [availableCategories, emergencyFund] = await Promise.all([
            getAvailableEfCategories(rawConfig),
            getEmergencyFundStatus(),
        ]);
        const config = hydrateDefaultConfig(rawConfig, availableCategories);

        return NextResponse.json({
            ok: true,
            config,
            availableCategories,
            defaults: getDefaultEfBurnConfig(),
            emergencyFund,
        });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
