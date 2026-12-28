/**
 * ipoData/liveSync.ts — Live Indian IPO sync with official NSE India APIs.
 *
 * Responsibilities:
 * - Fetch live current and upcoming IPOs directly from official NSE endpoints.
 * - Parse consolidated NSE+BSE bidding details (QIB + MF/DFI mix, bNII/sNII, Retail).
 * - Parse exact Fresh Issue vs OFS split and Anchor Allocation tranche from NSE issueInfo.
 * - Upsert real records into PostgreSQL (prisma.ipoListing) with correct IST dates.
 * - Grey Market Premium (GMP) scraping was removed following SEBI's directive barring GMP feeds.
 */

import { prisma } from "../../lib/prisma";
import { formatIstDateStr, normalizeDate } from "./index";
import type { IpoIssueType, IpoStatus } from "./types";

interface NseCurrentIssue {
  companyName: string;
  symbol: string;
  series?: string;
  status: string;
  issueStartDate: string;
  issueEndDate: string;
  issuePrice?: string;
  issueSize?: string;
  noOfTime?: string;
  noOfTotalMeantcons?: string;
  noOfSharesOffered?: string;
  noOfShareOfferedcons?: string;
  lotSize?: string;
  issueType?: string;
  category?: string;
  isBse?: string;
}

interface NseBidRow {
  category?: string;
  noOfTime?: string;
  noOfTotalMeant?: string;
  noOfsharesBid?: string;
  noOfSharesBid?: string;
  srNo?: string | null;
}

interface ParsedIssueStructure {
  issueSizeCr: number;
  freshIssueCr: number;
  ofsCr: number;
  hasAnchor: boolean | null;
  anchorSizeCr: number | null;
}

function parseNseDate(dateStr: string): Date {
  const months: Record<string, number> = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
  };
  const parts = dateStr.trim().split("-");
  if (parts.length === 3) {
    const day = parseInt(parts[0], 10);
    const mon = months[parts[1]] ?? 0;
    const year = parseInt(parts[2], 10);
    return new Date(Date.UTC(year, mon, day));
  }
  return new Date();
}

function parsePriceRange(priceStr?: string): { floor: number; cap: number } {
  if (!priceStr) return { floor: 100, cap: 100 };
  const nums = priceStr.match(/\d+(\.\d+)?/g);
  if (nums && nums.length >= 2) {
    return { floor: parseFloat(nums[0]), cap: parseFloat(nums[1]) };
  } else if (nums && nums.length === 1) {
    return { floor: parseFloat(nums[0]), cap: parseFloat(nums[0]) };
  }
  return { floor: 100, cap: 100 };
}

function parseNum(raw?: string | number | null): number {
  if (raw == null) return 0;
  const cleaned = String(raw).replace(/,/g, "").trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseAmountToCr(segment: string, priceCap: number): number {
  const money = segment.match(/rs\.?\s*([\d,.]+)\s*(million|crore|cr)/i);
  if (money) {
    const val = parseNum(money[1]);
    const cr = money[2].toLowerCase() === "million" ? val / 10 : val;
    return Math.round(cr * 100) / 100;
  }
  const shares = segment.match(/([\d,.]+)\s*equity\s*shares/i);
  if (shares && priceCap > 0) {
    return Math.round(((parseNum(shares[1]) * priceCap) / 1e7) * 100) / 100;
  }
  return 0;
}

export function parseNseIssueStructure(params: {
  issueSizeText?: string | null;
  issueTypeLabel?: string | null;
  priceCap: number;
  fallbackSharesOffered?: string | number | null;
  hasAnchorLink?: boolean;
  hasIssueInfoRows?: boolean;
}): ParsedIssueStructure {
  const text = (params.issueSizeText || "").replace(/\s+/g, " ");
  const typeLabel = (params.issueTypeLabel || "").toLowerCase();

  let freshIssueCr = 0;
  let ofsCr = 0;
  let anchorSizeCr: number | null = null;

  const freshMatch = text.match(/fresh\s+issue\s+(?:aggregating\s+)?(?:of\s+)?(?:up\s*to|upto)?\s*(rs\.?\s*[\d,.]+\s*(?:million|crore|cr)|[\d,.]+\s*equity\s*shares)/i);
  if (freshMatch) {
    freshIssueCr = parseAmountToCr(freshMatch[1], params.priceCap);
  }

  // Handles NSE's occasional "Offer of sale" and "of up to" phrasing alongside "Offer for Sale".
  const ofsMatch = text.match(/offer\s+(?:for|of)\s+sale\s+(?:aggregating\s+)?(?:of\s+)?(?:up\s*to|upto)?\s*(rs\.?\s*[\d,.]+\s*(?:million|crore|cr)|[\d,.]+\s*equity\s*shares)/i);
  if (ofsMatch) {
    ofsCr = parseAmountToCr(ofsMatch[1], params.priceCap);
  }

  const anchorMatch = text.match(/anchor\s+(?:allocation|investor)(?:\s+portion)?\s*(?:aggregating\s+)?(?:of\s+)?(?:up\s*to|upto)?\s*(rs\.?\s*[\d,.]+\s*(?:million|crore|cr)|[\d,.]+\s*equity\s*shares)/i);
  if (anchorMatch) {
    const parsedAnchor = parseAmountToCr(anchorMatch[1], params.priceCap);
    anchorSizeCr = parsedAnchor > 0 ? parsedAnchor : null;
  }

  const sharesTotalCr =
    params.fallbackSharesOffered && params.priceCap > 0
      ? Math.round(((parseNum(params.fallbackSharesOffered) * params.priceCap) / 1e7) * 100) / 100
      : 0;

  // Fall back to NSE issueType label when text doesn't enumerate fresh/OFS (common on SME).
  if (freshIssueCr === 0 && ofsCr === 0 && sharesTotalCr > 0) {
    if (typeLabel.includes("fresh") && !typeLabel.includes("offer")) {
      freshIssueCr = sharesTotalCr;
    } else if (typeLabel.includes("offer") && !typeLabel.includes("fresh")) {
      ofsCr = sharesTotalCr;
    }
  }

  const issueSizeCr = Math.round((freshIssueCr + ofsCr > 0 ? freshIssueCr + ofsCr : sharesTotalCr) * 100) / 100;

  let hasAnchor: boolean | null = null;
  if (anchorSizeCr != null && anchorSizeCr > 0) {
    hasAnchor = true;
  } else if (params.hasAnchorLink) {
    hasAnchor = true;
  } else if (params.hasIssueInfoRows) {
    hasAnchor = false;
  }

  return { issueSizeCr, freshIssueCr, ofsCr, hasAnchor, anchorSizeCr };
}

interface NseDetailData {
  lotSize: number;
  issueSizeCr: number;
  freshIssueCr: number;
  ofsCr: number;
  hasAnchor: boolean | null;
  anchorSizeCr: number | null;
  qibSub: number;
  niiSub: number;
  bNiiSub: number | null;
  sNiiSub: number | null;
  qibMfSharePct: number | null;
  qibDfiSharePct: number | null;
  retailSub: number;
  totalSub: number;
  rhpUrl: string;
}

function extractBidMetrics(rows: NseBidRow[]) {
  let qibSub = 0;
  let niiSub = 0;
  let bNiiSub: number | null = null;
  let sNiiSub: number | null = null;
  let retailSub = 0;
  let totalSub = 0;
  let qibBids = 0;
  let mfBids = 0;
  let dfiBids = 0;

  for (const row of rows) {
    const sr = (row.srNo || "").trim();
    const cat = (row.category || "").toLowerCase();
    const timesRaw = row.noOfTotalMeant ?? row.noOfTime;
    const times = Math.round(parseNum(timesRaw) * 100) / 100;
    const bids = parseNum(row.noOfSharesBid ?? row.noOfsharesBid);

    if (sr === "1" || (cat.includes("qualified institutional") && !sr)) {
      qibSub = times;
      qibBids = bids;
    } else if (sr === "1(b)" || cat.includes("domestic financial")) {
      dfiBids = bids;
    } else if (sr === "1(c)" || cat === "mutual funds") {
      mfBids = bids;
    } else if (sr === "2" || (cat === "non institutional investors" && !cat.includes("bid amount"))) {
      niiSub = times;
    } else if (sr === "2.1" || cat.includes("more than ten lakh")) {
      bNiiSub = times;
    } else if (sr === "2.2" || cat.includes("upto ten lakh")) {
      sNiiSub = times;
    } else if (sr === "3" || cat.includes("retail individual")) {
      retailSub = times;
    } else if (cat === "total") {
      totalSub = times;
    }
  }

  const qibMfSharePct = qibBids > 0 ? Math.round((mfBids / qibBids) * 1000) / 10 : null;
  const qibDfiSharePct = qibBids > 0 ? Math.round((dfiBids / qibBids) * 1000) / 10 : null;

  return { qibSub, niiSub, bNiiSub, sNiiSub, qibMfSharePct, qibDfiSharePct, retailSub, totalSub };
}

async function fetchNseIpoDetail(
  item: NseCurrentIssue,
  defaultLotSize: number,
  defaultCap: number,
): Promise<NseDetailData> {
  const fallbackStruct = parseNseIssueStructure({
    issueTypeLabel: item.issueType,
    priceCap: defaultCap,
    fallbackSharesOffered: item.noOfShareOfferedcons ?? item.noOfSharesOffered ?? item.issueSize,
  });

  const defaultRes: NseDetailData = {
    lotSize: defaultLotSize,
    issueSizeCr: fallbackStruct.issueSizeCr,
    freshIssueCr: fallbackStruct.freshIssueCr,
    ofsCr: fallbackStruct.ofsCr,
    hasAnchor: fallbackStruct.hasAnchor,
    anchorSizeCr: fallbackStruct.anchorSizeCr,
    qibSub: 0,
    niiSub: 0,
    bNiiSub: null,
    sNiiSub: null,
    qibMfSharePct: null,
    qibDfiSharePct: null,
    retailSub: 0,
    totalSub: Math.round(Math.max(parseNum(item.noOfTotalMeantcons), parseNum(item.noOfTime)) * 100) / 100,
    rhpUrl: "https://www.sebi.gov.in",
  };

  try {
    const res = await fetch(`https://www.nseindia.com/api/ipo-detail?symbol=${encodeURIComponent(item.symbol)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json",
      },
    });
    if (!res.ok) return defaultRes;
    const json = await res.json();

    // 1. Lot size, RHP & exact issue structure (Fresh / OFS / Anchor)
    const dataList: Array<{ title?: string | null; value?: string | null }> = json.issueInfo?.dataList || [];
    const lotItem = dataList.find((d) => {
      const t = (d.title || "").toLowerCase();
      return t.includes("lot") || t.includes("minimum order");
    });
    let lotSize = defaultLotSize;
    if (lotItem?.value) {
      const match = lotItem.value.match(/\d+/);
      if (match) lotSize = parseInt(match[0], 10);
    }

    const rhpItem = dataList.find((d) => {
      const t = (d.title || "").toLowerCase();
      return t.includes("red herring") || t.includes("prospectus");
    });
    let rhpUrl = defaultRes.rhpUrl;
    if (rhpItem?.value && rhpItem.value.includes("http")) {
      const urlMatch = rhpItem.value.match(/https?:\/\/[^\s"'<>]+/);
      if (urlMatch) rhpUrl = urlMatch[0];
    }

    const issueSizeItem = dataList.find((d) => (d.title || "").toLowerCase().includes("issue size"));
    const anchorItem = dataList.find((d) => (d.title || "").toLowerCase().includes("anchor allocation"));
    const hasAnchorLink = Boolean(anchorItem?.value && anchorItem.value.includes("http"));
    const hasIssueInfoRows = Boolean(issueSizeItem?.value);

    const parsedStruct = parseNseIssueStructure({
      issueSizeText: issueSizeItem?.value,
      issueTypeLabel: item.issueType,
      priceCap: defaultCap,
      fallbackSharesOffered: item.noOfShareOfferedcons ?? item.noOfSharesOffered ?? item.issueSize,
      hasAnchorLink,
      hasIssueInfoRows,
    });

    // 2. Prefer consolidated NSE+BSE activeCat over NSE-only bidDetails.
    const activeRows: NseBidRow[] = json.activeCat?.dataList || [];
    const nseRows: NseBidRow[] = json.bidDetails || [];
    const activeMetrics = extractBidMetrics(activeRows);
    const nseMetrics = extractBidMetrics(nseRows);
    const chosen = activeMetrics.totalSub > 0 || activeMetrics.qibSub > 0 || activeMetrics.retailSub > 0
      ? activeMetrics
      : nseMetrics;

    const currentCons = Math.round(parseNum(item.noOfTotalMeantcons) * 100) / 100;
    const currentNse = Math.round(parseNum(item.noOfTime) * 100) / 100;
    const graphTotal = Math.round(parseNum(json.demandGraphALL?.noOfTimesIssueSubscribed ?? json.demandGraph?.noOfTimesIssueSubscribed) * 100) / 100;
    const totalSub = Math.max(chosen.totalSub, currentCons, currentNse, graphTotal);

    return {
      lotSize: lotSize > 0 ? lotSize : (defaultCap > 0 ? Math.max(1, Math.floor(14800 / defaultCap)) : 100),
      issueSizeCr: parsedStruct.issueSizeCr,
      freshIssueCr: parsedStruct.freshIssueCr,
      ofsCr: parsedStruct.ofsCr,
      hasAnchor: parsedStruct.hasAnchor,
      anchorSizeCr: parsedStruct.anchorSizeCr,
      qibSub: chosen.qibSub,
      niiSub: chosen.niiSub,
      bNiiSub: chosen.bNiiSub,
      sNiiSub: chosen.sNiiSub,
      qibMfSharePct: chosen.qibMfSharePct,
      qibDfiSharePct: chosen.qibDfiSharePct,
      retailSub: chosen.retailSub,
      totalSub,
      rhpUrl,
    };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[ipoData/liveSync] NSE detail error for ${item.symbol}:`, msg);
    return defaultRes;
  }
}

let lastLiveSyncTime = 0;
let activeSyncPromise: Promise<{ updatedCount: number }> | null = null;
const SYNC_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes cache cooldown

/**
 * Synchronize real live Indian IPOs from NSE India into PostgreSQL.
 */
export async function syncLiveIpos(options?: { force?: boolean }): Promise<{ updatedCount: number }> {
  const now = Date.now();
  if (!options?.force && now - lastLiveSyncTime < SYNC_COOLDOWN_MS) {
    return { updatedCount: 0 };
  }

  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    try {
      // 1. Fetch current and upcoming issues in parallel from official NSE APIs
      const [currRes, upRes] = await Promise.all([
        fetch("https://www.nseindia.com/api/ipo-current-issue", {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "application/json",
          },
        }),
        fetch("https://www.nseindia.com/api/all-upcoming-issues?category=ipo", {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "application/json",
          },
        }),
      ]);

      const currentList: NseCurrentIssue[] = currRes.ok ? await currRes.json() : [];
      const upcomingList: NseCurrentIssue[] = upRes.ok ? await upRes.json() : [];

      // Deduplicate by symbol
      const mergedMap = new Map<string, NseCurrentIssue>();
      for (const item of [...currentList, ...upcomingList]) {
        if (item && item.symbol) {
          mergedMap.set(item.symbol, item);
        }
      }

      if (mergedMap.size === 0) {
        console.warn("[ipoData/liveSync] No issues returned from NSE.");
        return { updatedCount: 0 };
      }

      const todayStr = formatIstDateStr(new Date());
      const todayUtc = normalizeDate(todayStr);

      let updatedCount = 0;

      for (const item of mergedMap.values()) {
        const openDate = parseNseDate(item.issueStartDate);
        const closeDate = parseNseDate(item.issueEndDate);
        const { floor, cap } = parsePriceRange(item.issuePrice);
        const issueType: IpoIssueType = item.series === "SME" ? "SME" : "MAINBOARD";

        // Default lot size calculation
        let defaultLotSize = 100;
        if (item.lotSize) {
          const parsed = parseInt(item.lotSize, 10);
          if (parsed > 0) defaultLotSize = parsed;
        } else if (issueType === "SME") {
          defaultLotSize = 1200;
        } else if (cap > 0) {
          defaultLotSize = Math.max(1, Math.floor(14800 / cap));
        }

        // Fetch consolidated bidding, anchor & Fresh/OFS structure from NSE detail
        const detail = await fetchNseIpoDetail(item, defaultLotSize, cap);
        const finalLotSize = detail.lotSize;
        const minInvestment = cap * finalLotSize;

        // Status determination in IST
        let status: IpoStatus = "OPEN";
        if (item.status?.toLowerCase() === "closed" || closeDate < todayUtc) {
          status = "CLOSED";
        } else if (openDate > todayUtc) {
          status = "UPCOMING";
        } else {
          status = "OPEN";
        }

        const exchange = item.isBse === "1" ? "BSE" : "NSE";
        const structureLabel =
          detail.freshIssueCr > 0 && detail.ofsCr > 0
            ? `${Math.round((detail.freshIssueCr / (detail.freshIssueCr + detail.ofsCr)) * 100)}% Fresh Issue`
            : detail.ofsCr > 0
              ? "100% Offer for Sale"
              : detail.freshIssueCr > 0
                ? "100% Fresh Issue"
                : item.issueType || "Book Built";

        await prisma.ipoListing.upsert({
          where: { symbol: item.symbol },
          create: {
            companyName: item.companyName,
            symbol: item.symbol,
            exchange,
            issueType,
            openDate: normalizeDate(openDate),
            closeDate: normalizeDate(closeDate),
            allotmentDate: null,
            listingDate: null,
            priceFloor: floor,
            priceCap: cap,
            lotSize: finalLotSize,
            minInvestment,
            issueSizeCr: detail.issueSizeCr,
            freshIssueCr: detail.freshIssueCr,
            ofsCr: detail.ofsCr,
            gmpAmount: 0,
            gmpPercent: 0,
            gmpTrend: "STABLE",
            qibSub: detail.qibSub,
            niiSub: detail.niiSub,
            bNiiSub: detail.bNiiSub,
            sNiiSub: detail.sNiiSub,
            qibMfSharePct: detail.qibMfSharePct,
            qibDfiSharePct: detail.qibDfiSharePct,
            hasAnchor: detail.hasAnchor,
            anchorSizeCr: detail.anchorSizeCr,
            retailSub: detail.retailSub,
            totalSub: detail.totalSub,
            peRatio: null,
            industryPe: null,
            revenueGrowthPct: null,
            patMarginPct: null,
            ronwPct: null,
            debtToEquity: null,
            status,
            rhpUrl: detail.rhpUrl,
            summaryThesis: `${item.companyName} (${issueType} on ${exchange}, ${structureLabel}). Price band ₹${floor}–₹${cap}, consolidated subscription ${detail.totalSub}x.`,
            keyRisks: JSON.stringify(["Market volatility and post-listing liquidity risk"]),
          },
          update: {
            companyName: item.companyName,
            exchange,
            issueType,
            openDate: normalizeDate(openDate),
            closeDate: normalizeDate(closeDate),
            priceFloor: floor,
            priceCap: cap,
            lotSize: finalLotSize,
            minInvestment,
            issueSizeCr: detail.issueSizeCr,
            freshIssueCr: detail.freshIssueCr,
            ofsCr: detail.ofsCr,
            qibSub: detail.qibSub,
            niiSub: detail.niiSub,
            bNiiSub: detail.bNiiSub,
            sNiiSub: detail.sNiiSub,
            qibMfSharePct: detail.qibMfSharePct,
            qibDfiSharePct: detail.qibDfiSharePct,
            hasAnchor: detail.hasAnchor,
            anchorSizeCr: detail.anchorSizeCr,
            retailSub: detail.retailSub,
            totalSub: detail.totalSub,
            status,
            rhpUrl: detail.rhpUrl,
            summaryThesis: `${item.companyName} (${issueType} on ${exchange}, ${structureLabel}). Price band ₹${floor}–₹${cap}, consolidated subscription ${detail.totalSub}x.`,
          },
        });

        updatedCount++;
      }

      // Ensure older historical benchmarks (Waaree, Afcons, etc.) are correctly set to LISTED with authentic 2024 dates
      const historicalBenchmarks = [
        { symbol: "WAAREE", open: "2024-10-21", close: "2024-10-23", listing: "2024-10-28" },
        { symbol: "AFCONS", open: "2024-10-25", close: "2024-10-29", listing: "2024-11-04" },
        { symbol: "GODAVARI", open: "2024-10-23", close: "2024-10-25", listing: "2024-10-30" },
        { symbol: "DEEPAKENG", open: "2024-10-21", close: "2024-10-23", listing: "2024-10-28" },
        { symbol: "SWIGGY", open: "2024-11-06", close: "2024-11-08", listing: "2024-11-13" },
        { symbol: "HYUNDAI", open: "2024-10-15", close: "2024-10-17", listing: "2024-10-22" },
        { symbol: "BAJAJHFL", open: "2024-09-09", close: "2024-09-11", listing: "2024-09-16" },
        { symbol: "NTPCGREEN", open: "2024-11-19", close: "2024-11-22", listing: "2024-11-27" },
      ];

      for (const h of historicalBenchmarks) {
        await prisma.ipoListing.updateMany({
          where: { symbol: h.symbol },
          data: {
            status: "LISTED",
            openDate: normalizeDate(h.open),
            closeDate: normalizeDate(h.close),
            listingDate: normalizeDate(h.listing),
          },
        });
      }

      lastLiveSyncTime = Date.now();
      console.info(`[ipoData/liveSync] Successfully synced ${updatedCount} live IPOs from NSE.`);
      return { updatedCount };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[ipoData/liveSync] Error syncing live IPOs:", msg);
      return { updatedCount: 0 };
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}

