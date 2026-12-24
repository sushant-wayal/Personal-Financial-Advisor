import { NextResponse } from "next/server";
import { prisma } from "../../../src/lib/prisma";
import { calculateAveragedMonthlyIncomeAndExpense, getEnhancedProfile } from "../../../src/services/analytics";

const VALID_EF_STRATEGIES = ["BALANCED", "AGGRESSIVE_EF", "ACCELERATED_GOALS", "STRICT"];

export const dynamic = "force-dynamic";

export async function GET() {
    try {
        const profile = await getEnhancedProfile();
        return NextResponse.json({
            ok: true,
            averagesLive: true,
            profile: profile || {
                balance: 0,
                brokerBalance: 0,
                emergencyFundMonths: 6,
                efStrategy: "BALANCED",
                currency: "INR"
            }
        });
    } catch (e: unknown) {
        return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
}

export async function PUT(req: Request) {
    try {
        const body = await req.json();

        // Validate emergencyFundMonths: must be >= 3 if provided
        const incomingMonths = body.emergencyFundMonths != null ? Number(body.emergencyFundMonths) : null;
        if (incomingMonths !== null && (!Number.isInteger(incomingMonths) || incomingMonths < 3)) {
            return NextResponse.json({ error: "emergencyFundMonths must be an integer >= 3" }, { status: 400 });
        }

        // Validate efStrategy if provided
        const incomingStrategy = typeof body.efStrategy === "string" ? body.efStrategy.toUpperCase() : null;
        if (incomingStrategy && !VALID_EF_STRATEGIES.includes(incomingStrategy)) {
            return NextResponse.json({ error: `efStrategy must be one of: ${VALID_EF_STRATEGIES.join(", ")}` }, { status: 400 });
        }

        const existing = await prisma.financialProfile.findFirst();
        const averages = await calculateAveragedMonthlyIncomeAndExpense();

        const numOr = (val: unknown, fallback: number) =>
            val != null && val !== "" && Number.isFinite(Number(val)) ? Number(val) : fallback;
        const boolOr = (val: unknown, fallback: boolean) => (typeof val === "boolean" ? val : fallback);

        const investmentData = {
            salaryCycleDays: Math.max(30, Math.min(33, numOr(body.salaryCycleDays, existing?.salaryCycleDays ?? 33))),
            autoSalaryCycle: boolOr(body.autoSalaryCycle, existing?.autoSalaryCycle ?? true),
            crisisInvestableRate: numOr(body.crisisInvestableRate, existing?.crisisInvestableRate ?? 0),
            efBuildingInvestableRate: numOr(body.efBuildingInvestableRate, existing?.efBuildingInvestableRate ?? 15),
            wealthBuildingInvestableRate: numOr(body.wealthBuildingInvestableRate, existing?.wealthBuildingInvestableRate ?? 60),
            goalSprintInvestableRate: numOr(body.goalSprintInvestableRate, existing?.goalSprintInvestableRate ?? 40),
            stdEquityPct: numOr(body.stdEquityPct, existing?.stdEquityPct ?? 70),
            stdDebtPct: numOr(body.stdDebtPct, existing?.stdDebtPct ?? 20),
            stdGoldPct: numOr(body.stdGoldPct, existing?.stdGoldPct ?? 10),
            consEquityPct: numOr(body.consEquityPct, existing?.consEquityPct ?? 30),
            consDebtPct: numOr(body.consDebtPct, existing?.consDebtPct ?? 60),
            consGoldPct: numOr(body.consGoldPct, existing?.consGoldPct ?? 10),
            equityNifty50Pct: numOr(body.equityNifty50Pct, existing?.equityNifty50Pct ?? 60),
            equityNiftyNext50Pct: numOr(body.equityNiftyNext50Pct, existing?.equityNiftyNext50Pct ?? 20),
            equityMidcapPct: numOr(body.equityMidcapPct, existing?.equityMidcapPct ?? 20),
            crisisStockRate: numOr(body.crisisStockRate, existing?.crisisStockRate ?? 0),
            efBuildingStockRate: numOr(body.efBuildingStockRate, existing?.efBuildingStockRate ?? 10),
            wealthBuildingStockRate: numOr(body.wealthBuildingStockRate, existing?.wealthBuildingStockRate ?? 40),
            goalSprintStockRate: numOr(body.goalSprintStockRate, existing?.goalSprintStockRate ?? 25),
            stockCarryForwardPct: numOr(body.stockCarryForwardPct, existing?.stockCarryForwardPct ?? 50),
        };

        // Validate MF % + Stock % <= 100 for each phase
        const phaseChecks = [
            {
                phase: "Wealth Building",
                mf: investmentData.wealthBuildingInvestableRate,
                stock: investmentData.wealthBuildingStockRate,
            },
            {
                phase: "Goal Sprint",
                mf: investmentData.goalSprintInvestableRate,
                stock: investmentData.goalSprintStockRate,
            },
            {
                phase: "EF Building",
                mf: investmentData.efBuildingInvestableRate,
                stock: investmentData.efBuildingStockRate,
            },
            {
                phase: "Crisis",
                mf: investmentData.crisisInvestableRate,
                stock: investmentData.crisisStockRate,
            },
        ];

        for (const p of phaseChecks) {
            const sum = p.mf + p.stock;
            if (sum > 100) {
                return NextResponse.json({
                    error: `${p.phase} phase total allocation (${p.mf}% MF + ${p.stock}% Stock = ${sum}%) cannot exceed 100% of surplus.`
                }, { status: 400 });
            }
        }



        if (existing) {
            const updated = await prisma.financialProfile.update({
                where: { id: existing.id },
                data: {
                    ownerName: body.ownerName ?? existing.ownerName,
                    currency: body.currency ?? existing.currency,
                    balance: typeof body.balance === "number" ? body.balance : existing.balance,
                    brokerBalance:
                        typeof body.brokerBalance === "number" && Number.isFinite(body.brokerBalance)
                            ? Math.max(0, Number(body.brokerBalance.toFixed(2)))
                            : existing.brokerBalance,
                    monthlyIncome: typeof body.monthlyIncome === "number" ? body.monthlyIncome : existing.monthlyIncome,
                    monthlyExpenses: typeof body.monthlyExpenses === "number" ? body.monthlyExpenses : existing.monthlyExpenses,
                    emergencyFundMonths: incomingMonths !== null ? incomingMonths : existing.emergencyFundMonths,
                    efStrategy: incomingStrategy || existing.efStrategy || "BALANCED",
                    ...investmentData,
                },
            });
            updated.monthlyIncome = averages.monthlyIncome;
            updated.monthlyExpenses = averages.monthlyExpenses;
            return NextResponse.json({ ok: true, profile: updated });
        }

        const created = await prisma.financialProfile.create({
            data: {
                ownerName: body.ownerName || null,
                currency: body.currency || "INR",
                balance: typeof body.balance === "number" ? body.balance : 0,
                brokerBalance:
                    typeof body.brokerBalance === "number" && Number.isFinite(body.brokerBalance)
                        ? Math.max(0, Number(body.brokerBalance.toFixed(2)))
                        : 0,
                monthlyIncome: typeof body.monthlyIncome === "number" ? body.monthlyIncome : averages.monthlyIncome,
                monthlyExpenses: typeof body.monthlyExpenses === "number" ? body.monthlyExpenses : averages.monthlyExpenses,
                emergencyFundMonths: incomingMonths !== null ? incomingMonths : 6,
                efStrategy: incomingStrategy || "BALANCED",
                ...investmentData,
            },
        });
        return NextResponse.json({ ok: true, profile: created });
    } catch (e: any) {
        return NextResponse.json({ error: e.message || String(e) }, { status: 500 });
    }
}

export async function PATCH(req: Request) {
    try {
        const body = await req.json();
        const incoming = Number(body.brokerBalance);
        if (body.brokerBalance == null || !Number.isFinite(incoming) || incoming < 0) {
            return NextResponse.json({ error: "brokerBalance must be a non-negative number" }, { status: 400 });
        }

        const nextBrokerBalance = Number(incoming.toFixed(2));
        const existing = await prisma.financialProfile.findFirst({ select: { id: true } });
        const updated = existing
            ? await prisma.financialProfile.update({
                where: { id: existing.id },
                data: { brokerBalance: nextBrokerBalance },
            })
            : await prisma.financialProfile.create({
                data: { currency: "INR", balance: 0, brokerBalance: nextBrokerBalance },
            });

        return NextResponse.json({ ok: true, profile: updated });
    } catch (e: unknown) {
        return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
}
