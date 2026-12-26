import { roundTo } from "@/src/services/shared/math";

/**
 * Domain service for Employee Provident Fund (EPF) calculations.
 */

export type EpfInterestCreditFrequency = "YEARLY" | "MONTHLY";

export const DEFAULT_EPF_INTEREST_CREDIT_FREQUENCY: EpfInterestCreditFrequency = "YEARLY";
export const DEFAULT_EPF_ANNUAL_CREDIT_DATE = "03-31";

const MM_DD_REGEX = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export interface EpfMonthlyCreditParams {
    currentBalance: number;
    monthlyEmployeeContribution: number;
    monthlyEmployerContribution: number;
    currentInterestRate: number;
    accruedInterest?: number;
}

export interface EpfMonthlyCreditResult {
    monthlyInterest: number;
    totalContribution: number;
    balanceBeforeContribution: number;
    newBalance: number;
    newAccruedInterest: number;
}

export function normalizeEpfInterestCreditFrequency(value: unknown): EpfInterestCreditFrequency {
    if (typeof value === "string" && value.trim().toUpperCase() === "MONTHLY") {
        return "MONTHLY";
    }
    return DEFAULT_EPF_INTEREST_CREDIT_FREQUENCY;
}

export function isValidAnnualInterestCreditDate(value: unknown): value is string {
    if (typeof value !== "string" || !MM_DD_REGEX.test(value)) {
        return false;
    }
    const [mm, dd] = value.split("-").map(Number);
    // Validate against a leap year so 02-29 is accepted while 02-30 / 04-31 are rejected.
    const check = new Date(Date.UTC(2024, mm - 1, dd));
    return check.getUTCMonth() === mm - 1 && check.getUTCDate() === dd;
}

export function isAnnualCreditDateMatch(
    annualInterestCreditDate: string | null | undefined,
    year: number,
    monthIndex: number,
    day: number
): boolean {
    const raw = isValidAnnualInterestCreditDate(annualInterestCreditDate)
        ? annualInterestCreditDate
        : DEFAULT_EPF_ANNUAL_CREDIT_DATE;
    const [targetMonth, targetDay] = raw.split("-").map(Number);
    if (monthIndex + 1 !== targetMonth) {
        return false;
    }
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    return day === Math.min(targetDay, daysInMonth);
}

export function validateEpfAccountInput(data: Record<string, unknown>): string | null {
    if (data.interestCreditFrequency !== undefined) {
        const raw = typeof data.interestCreditFrequency === "string"
            ? data.interestCreditFrequency.trim().toUpperCase()
            : "";
        if (raw !== "YEARLY" && raw !== "MONTHLY") {
            return "interestCreditFrequency must be YEARLY or MONTHLY";
        }
    }
    if (data.annualInterestCreditDate !== undefined && !isValidAnnualInterestCreditDate(data.annualInterestCreditDate)) {
        return "annualInterestCreditDate must be a valid MM-DD date (e.g. 03-31)";
    }
    return null;
}

/**
 * Calculates monthly EPF interest based on annual interest rate
 * and the balance available before that month's contribution credit.
 *
 * @param balanceBeforeContribution EPF balance before monthly contribution
 * @param annualInterestRate Annual interest rate as percentage (e.g. 8.25)
 * @returns Monthly interest credited, rounded to 2 decimal places
 */
export function calculateMonthlyEpfInterest(
    balanceBeforeContribution: number,
    annualInterestRate: number
): number {
    if (!Number.isFinite(balanceBeforeContribution) || balanceBeforeContribution <= 0) {
        return 0;
    }
    if (!Number.isFinite(annualInterestRate) || annualInterestRate <= 0) {
        return 0;
    }

    const monthlyRate = (annualInterestRate / 100) / 12;
    return roundTo(balanceBeforeContribution * monthlyRate);
}

/**
 * Computes monthly EPF credit:
 * 1. Folds any leftover legacy accrued interest into the balance.
 * 2. Calculates monthly interest based on balance BEFORE that month's contribution credit.
 * 3. Credits the monthly interest into the balance.
 * 4. Credits monthly employee and employer contributions into the balance.
 */
export function processEpfMonthlyCredit(params: EpfMonthlyCreditParams): EpfMonthlyCreditResult {
    let balance = Number.isFinite(params.currentBalance) ? params.currentBalance : 0;
    const legacyAccrued = Number.isFinite(params.accruedInterest) && (params.accruedInterest ?? 0) > 0 
        ? (params.accruedInterest ?? 0) 
        : 0;
    
    // Fold any legacy accrued interest from previous annual model into the opening balance
    balance += legacyAccrued;

    // Interest is calculated on the balance before this month's contribution
    const balanceBeforeContribution = balance;
    const monthlyInterest = calculateMonthlyEpfInterest(balanceBeforeContribution, params.currentInterestRate);
    
    // Credit monthly interest first
    balance += monthlyInterest;

    // Credit monthly contributions
    const empContrib = Math.max(0, Number.isFinite(params.monthlyEmployeeContribution) ? params.monthlyEmployeeContribution : 0);
    const emplyrContrib = Math.max(0, Number.isFinite(params.monthlyEmployerContribution) ? params.monthlyEmployerContribution : 0);
    const totalContribution = empContrib + emplyrContrib;
    balance += totalContribution;

    return {
        monthlyInterest,
        totalContribution,
        balanceBeforeContribution,
        newBalance: roundTo(balance),
        newAccruedInterest: 0,
    };
}
