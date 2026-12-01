import { NextResponse } from "next/server";
import { getEmergencyFundStatus } from "../../../../src/services/emergencyFund";
import { setEfSubPref, setEfTxOverride, VALID_EF_CLASSIFICATIONS, type EfTxClassification } from "../../../../src/services/efOverrides";

export async function POST(req: Request) {
    try {
        const body = (await req.json()) as {
            txId?: string;
            classification?: string | null;
            reason?: string | null;
            isEssential?: boolean | null;
            subId?: string;
            includeInEf?: boolean;
            amountPolicy?: "LATEST" | "MEDIAN";
        };

        if (body.txId) {
            const classification = body.classification ? String(body.classification).trim().toUpperCase() : "AUTO";
            if (!VALID_EF_CLASSIFICATIONS.has(classification as EfTxClassification)) {
                return NextResponse.json({ error: `Invalid classification: ${classification}` }, { status: 400 });
            }
            await setEfTxOverride(String(body.txId), {
                classification,
                reason: body.reason ?? null,
                isEssential: typeof body.isEssential === "boolean" ? body.isEssential : null,
            });
        } else if (body.subId) {
            await setEfSubPref(String(body.subId), {
                includeInEf: typeof body.includeInEf === "boolean" ? body.includeInEf : undefined,
                isEssential: typeof body.isEssential === "boolean" ? body.isEssential : undefined,
                amountPolicy: body.amountPolicy,
            });
        } else {
            return NextResponse.json({ error: "txId or subId is required" }, { status: 400 });
        }

        const status = await getEmergencyFundStatus();
        return NextResponse.json({ ok: true, ...status });
    } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
