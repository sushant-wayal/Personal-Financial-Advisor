import { prisma } from "../lib/prisma";
import { extractEmailBody, fetchGmailMessage, getHeaderValue, listGmailHistory, searchGmailMessages } from "./gmail";
import { getConfiguredFinancialSenders, isApprovedFinancialSender } from "./gmail-sender-filter";
import { ingestTransaction } from "./transactionIngestion";
import { getStoredGmailWatch, renewGmailWatch, startGmailWatch } from "./gmail-watch.service";
import { isDepositorySender, parseDepositoryEmail } from "./depository-parser";
import { ingestMutualFundDepositoryAlert } from "./mutual-fund-webhook.service";
import { ingestStockEmailAlert, isBrokerStockSender } from "./stock-webhook.service";

const HISTORY_FALLBACK_DAYS = Number(process.env.GMAIL_HISTORY_FALLBACK_DAYS || 7);

type GmailHistorySyncInput = {
    emailAddress?: string;
    notificationHistoryId?: string;
    accessToken: string;
};

type GmailMessageItem = {
    id: string;
    internalDate?: string;
    payload?: any;
    snippet?: string;
};

function getWatchModel() {
    const watchModel = (prisma as any).gmailWatch;
    if (!watchModel) {
        throw new Error("gmail watch model not available");
    }
    return watchModel;
}

async function loadConfiguredSenders() {
    try {
        const senders = await getConfiguredFinancialSenders();
        console.info("[gmail-history] loaded configured senders", { count: senders.length, senders });
        return senders;
    } catch (error) {
        console.error("[gmail-history] failed to load senders", error);
        return [];
    }
}

async function processMessage(accessToken: string, messageId: string, configuredSenders: string[]) {
    try {
        console.info("[gmail-history] processing message", { messageId });
        const message = await fetchGmailMessage(accessToken, messageId) as GmailMessageItem;
        const fromHeader = getHeaderValue(message.payload, "From");
        console.info("[gmail-history] fetched message headers", {
            messageId,
            fromHeader,
            subject: getHeaderValue(message.payload, "Subject"),
        });

        if (!(await isApprovedFinancialSender(fromHeader, configuredSenders))) {
            console.info("[gmail-history] skipped unapproved sender", { messageId, fromHeader, configuredSenders });
            return { messageId, skipped: true, reason: "sender-not-approved" };
        }

        const rawText = String(extractEmailBody(message.payload) || message.snippet || "").trim();
        const subject = getHeaderValue(message.payload, "Subject") || "";
        const content = rawText || String(subject).trim();
        console.info("[gmail-history] extracted email content", {
            messageId,
            contentLength: content.length,
            hasBody: Boolean(rawText),
        });

        if (!content) {
            console.warn("[gmail-history] empty message content", { messageId });
            return { messageId, skipped: true, reason: "empty-message" };
        }

        // If email is a depository transaction alert (CDSL / NSDL / MF / Equity), process mutual funds and stocks
        if (isDepositorySender(fromHeader) || parseDepositoryEmail(content).isDepositoryAlert) {
            console.info("[gmail-history] detected depository transaction email, ingesting mutual fund & stock alerts", { messageId });
            const timestamp = message.internalDate ? new Date(Number(message.internalDate)) : undefined;
            const [mfRes, stockRes] = await Promise.all([
                ingestMutualFundDepositoryAlert({
                    messageId,
                    content,
                    timestamp,
                }),
                ingestStockEmailAlert({
                    messageId,
                    content,
                    subject,
                    fromHeader,
                    timestamp,
                }),
            ]);
            console.info("[gmail-history] depository ingestion result", { messageId, mfRes, stockRes });
        } else if (isBrokerStockSender(fromHeader)) {
            console.info("[gmail-history] detected broker email, checking for stock execution alert", { messageId });
            const stockRes = await ingestStockEmailAlert({
                messageId,
                content,
                subject,
                fromHeader,
                timestamp: message.internalDate ? new Date(Number(message.internalDate)) : undefined,
            });
            console.info("[gmail-history] broker stock ingestion result", { messageId, stockRes });
        }

        const result = await ingestTransaction({
            raw: content,
            rawText: content,
            source: "gmail",
            sourceMessageId: messageId,
            timestamp: message.internalDate ? new Date(Number(message.internalDate)) : undefined,
        });

        console.info("[gmail-history] ingestion result", {
            messageId,
            duplicate: Boolean((result as any).duplicate),
            transactionId: (result as any).transaction?.id,
            merchant: (result as any).transaction?.merchant,
        });

        return { messageId, skipped: false, duplicate: Boolean((result as any).duplicate), transaction: (result as any).transaction };
    } catch (error) {
        console.error("[gmail-history] message processing failed", { messageId, error });
        return { messageId, skipped: true, reason: "processing-failed" };
    }
}

async function collectHistoryMessageIds(accessToken: string, startHistoryId: string) {
    const messageIds = new Set<string>();
    let pageToken: string | undefined;
    let latestHistoryId = startHistoryId;

    console.info("[gmail-history] collecting history changes", { startHistoryId });

    do {
        const response = await listGmailHistory(accessToken, startHistoryId, pageToken);
        latestHistoryId = String(response.historyId || latestHistoryId);
        console.info("[gmail-history] history page", {
            historyId: response.historyId,
            pageToken: response.nextPageToken,
            recordCount: Array.isArray(response.history) ? response.history.length : 0,
        });
        for (const record of response.history || []) {
            for (const item of record.messagesAdded || []) {
                if (item?.message?.id) messageIds.add(String(item.message.id));
            }
            for (const item of record.labelsAdded || []) {
                if (item?.message?.id && Array.isArray(item.labelIds) && item.labelIds.includes("INBOX")) {
                    messageIds.add(String(item.message.id));
                }
            }
        }
        pageToken = response.nextPageToken;
    } while (pageToken);

    return { messageIds: Array.from(messageIds), latestHistoryId };
}

async function recoverWithRecentSenderSearch(accessToken: string, configuredSenders: string[]) {
    if (!configuredSenders.length) {
        console.warn("[gmail-history] recovery skipped because no senders are configured");
        return { processed: [], fallbackUsed: true };
    }

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - HISTORY_FALLBACK_DAYS);
    const y = cutoff.getFullYear();
    const m = String(cutoff.getMonth() + 1).padStart(2, "0");
    const d = String(cutoff.getDate()).padStart(2, "0");
    const fromQuery = configuredSenders.map((sender) => `from:${sender}`).join(" OR ");
    const query = configuredSenders.length > 1 ? `(${fromQuery}) after:${y}/${m}/${d}` : `${fromQuery} after:${y}/${m}/${d}`;
    console.info("[gmail-history] recovery search", { query });
    const messages = await searchGmailMessages(accessToken, query, 100);
    console.info("[gmail-history] recovery messages found", { count: messages.length });

    const processed = [];
    for (const message of messages) {
        if (!message?.id) continue;
        processed.push(await processMessage(accessToken, String(message.id), configuredSenders));
    }

    return { processed, fallbackUsed: true };
}

async function persistWatchHistory(email: string, historyId: string, expiration?: string | number) {
    const watchModel = getWatchModel();
    const existing = await watchModel.findUnique({ where: { email } });
    const expirationDate = expiration ? new Date(typeof expiration === "string" ? Number(expiration) : expiration) : existing?.expiration;

    if (existing) {
        return watchModel.update({
            where: { email },
            data: {
                historyId,
                ...(expirationDate ? { expiration: expirationDate } : {}),
            },
        });
    }

    return watchModel.create({
        data: {
            email,
            historyId,
            expiration: expirationDate || new Date(),
        },
    });
}

export async function syncGmailIncrementally(input: GmailHistorySyncInput) {
    console.info("[gmail-history] incremental sync start", {
        emailAddress: input.emailAddress,
        notificationHistoryId: input.notificationHistoryId,
    });
    const configuredSenders = await loadConfiguredSenders();
    if (!configuredSenders.length) {
        console.warn("[gmail-history] aborting sync because no configured senders exist");
        return { ok: true, processed: [], skipped: [], messageIds: [], reason: "no-configured-senders" };
    }

    const watch = await getStoredGmailWatch(input.emailAddress);
    if (!watch) {
        console.warn("[gmail-history] no watch row found, using recovery search and recreating watch", { emailAddress: input.emailAddress });
        const recovery = await recoverWithRecentSenderSearch(input.accessToken, configuredSenders);
        await startGmailWatch();
        return { ok: true, watchMissing: true, ...recovery };
    }

    const startHistoryId = String(watch.historyId || input.notificationHistoryId || "");
    if (!startHistoryId) {
        console.warn("[gmail-history] watch exists but has no start history id, using recovery search", { email: watch.email });
        const recovery = await recoverWithRecentSenderSearch(input.accessToken, configuredSenders);
        await renewGmailWatch(watch.email);
        return { ok: true, ...recovery };
    }

    try {
        const { messageIds, latestHistoryId } = await collectHistoryMessageIds(input.accessToken, startHistoryId);
        const processed = [];
        const skipped = [];

        console.info("[gmail-history] collected message ids", {
            count: messageIds.length,
            latestHistoryId,
            watchHistoryId: watch.historyId,
        });

        for (const messageId of messageIds) {
            const result = await processMessage(input.accessToken, messageId, configuredSenders);
            if ((result as any).skipped) skipped.push(result);
            else processed.push(result);
        }

        const nextHistoryId = input.notificationHistoryId || latestHistoryId || startHistoryId;
        await persistWatchHistory(watch.email, String(nextHistoryId), watch.expiration);

        console.info("[gmail-history] sync complete", {
            email: watch.email,
            processedCount: processed.length,
            skippedCount: skipped.length,
            nextHistoryId,
        });

        return {
            ok: true,
            processed,
            skipped,
            messageIds,
            historyId: nextHistoryId,
            fallbackUsed: false,
        };
    } catch (error: any) {
        const status = error?.response?.status;
        const reason = error?.response?.data?.error?.errors?.[0]?.reason || error?.response?.data?.error?.message;
        console.error("[gmail-history] incremental sync failed", { status, reason, error });

        if (status === 404 || reason === "historyIdInvalid" || reason === "failedPrecondition") {
            const recovery = await recoverWithRecentSenderSearch(input.accessToken, configuredSenders);
            const renewed = await renewGmailWatch(watch.email).catch((renewError) => {
                console.error("[gmail-history] watch renewal after recovery failed", renewError);
                return null;
            });

            return {
                ok: true,
                fallbackUsed: true,
                recovery,
                renewed: Boolean(renewed),
            };
        }

        throw error;
    }
}
