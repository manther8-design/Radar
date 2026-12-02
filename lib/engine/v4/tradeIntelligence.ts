// ============================================================
// PHASE 4.1–4.3: TRADE INTELLIGENCE, DELTA & IMBALANCE (6 STATES),
// AND INSTITUTIONAL LARGE TRADE ENGINE.
//
// Strictly works on real NormalizedTrade arrays ONLY (never fabricates
// fake ticks from OHLCV). When trades are absent, returns available: false.
// ============================================================

import type { NormalizedTrade } from "@/lib/types/market";

export type DeltaMarketState =
  | "PRICE_UP_DELTA_POS"
  | "PRICE_UP_DELTA_NEG"
  | "PRICE_DOWN_DELTA_POS"
  | "PRICE_DOWN_DELTA_NEG"
  | "FLAT_DELTA_POS"
  | "FLAT_DELTA_NEG"
  | "NEUTRAL"
  | "UNAVAILABLE";

export interface DeltaImbalanceReport {
  available: boolean;
  volumeDelta: number | null;
  cvd: number | null;
  deltaAcceleration: number | null; // recent half delta - early half delta
  deltaTrend: "ACCELERATING_UP" | "DECELERATING_UP" | "ACCELERATING_DOWN" | "DECELERATING_DOWN" | "REVERSAL_UP" | "REVERSAL_DOWN" | "FLAT" | "UNAVAILABLE";
  deltaDivergence: "BULLISH" | "BEARISH" | "NONE";
  deltaSpike: boolean;
  deltaExhaustion: boolean;
  aggressiveBuyRatio: number | null;  // 0..100
  aggressiveSellRatio: number | null; // 0..100
  buySellRatio: number | null;
  marketState: DeltaMarketState;
  marketStateAr: string;
  marketStateEn: string;
}

export interface LargeTradeReport {
  available: boolean;
  avgTradeSize: number | null;
  medianTradeSize: number | null;
  largeThreshold: number | null;
  largeBuyCount: number;
  largeSellCount: number;
  largeUnknownCount: number;
  largeTradeWaves: number; // consecutive clusters (>=2 large prints within 10s)
  isSingleOutlierOnly: boolean;
  repeatedLargeBuying: boolean;
  repeatedLargeSelling: boolean;
  institutionalActivityScore: number; // 0..100 (0 when unavailable)
  summaryAr: string;
}

export interface TradeIntelligenceReport {
  available: boolean;
  totalTrades: number;
  dedupedRemoved: number;
  bidAskCount: number;
  tickRuleCount: number;
  unknownCount: number;
  quoteClassifiedPct: number;
  tickRulePct: number;
  unknownPct: number;
  buyCount: number;
  sellCount: number;
  tradesPerMin: number | null;
  volumeChangeRatePct: number | null;
  tradeCountChangeRatePct: number | null;
  delta: DeltaImbalanceReport;
  largeTrades: LargeTradeReport;
}

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!;
}

/** Deduplicate trades by id (or venue+ts+price+qty) to protect Data Hub integrity. */
export function deduplicateTrades(trades: NormalizedTrade[]): { unique: NormalizedTrade[]; removed: number } {
  const seen = new Set<string>();
  const unique: NormalizedTrade[] = [];
  let removed = 0;
  for (const t of trades) {
    const key = t.id || `${t.venue}:${t.timestamp}:${t.price}:${t.quantity}`;
    if (seen.has(key)) {
      removed++;
      continue;
    }
    seen.add(key);
    unique.push(t);
  }
  return { unique, removed };
}

export function analyzeTradeIntelligence(rawTrades: NormalizedTrade[]): TradeIntelligenceReport {
  const { unique: trades, removed } = deduplicateTrades(rawTrades);
  if (!trades.length) {
    return {
      available: false,
      totalTrades: 0,
      dedupedRemoved: removed,
      bidAskCount: 0,
      tickRuleCount: 0,
      unknownCount: 0,
      quoteClassifiedPct: 0,
      tickRulePct: 0,
      unknownPct: 0,
      buyCount: 0,
      sellCount: 0,
      tradesPerMin: null,
      volumeChangeRatePct: null,
      tradeCountChangeRatePct: null,
      delta: {
        available: false,
        volumeDelta: null,
        cvd: null,
        deltaAcceleration: null,
        deltaTrend: "UNAVAILABLE",
        deltaDivergence: "NONE",
        deltaSpike: false,
        deltaExhaustion: false,
        aggressiveBuyRatio: null,
        aggressiveSellRatio: null,
        buySellRatio: null,
        marketState: "UNAVAILABLE",
        marketStateAr: "غير متاح — يتطلب Time & Sales حقيقي",
        marketStateEn: "Unavailable — requires real Time & Sales",
      },
      largeTrades: {
        available: false,
        avgTradeSize: null,
        medianTradeSize: null,
        largeThreshold: null,
        largeBuyCount: 0,
        largeSellCount: 0,
        largeUnknownCount: 0,
        largeTradeWaves: 0,
        isSingleOutlierOnly: false,
        repeatedLargeBuying: false,
        repeatedLargeSelling: false,
        institutionalActivityScore: 0,
        summaryAr: "غير متاح (لا توجد صفقات فردية حقيقية)",
      },
    };
  }

  // Sort ascending by timestamp for true temporal delta/velocity calculations
  const ordered = [...trades].sort((a, b) => a.timestamp - b.timestamp);
  const total = ordered.length;
  const bidAskCount = ordered.filter((t) => t.classification === "bid-ask").length;
  const tickRuleCount = ordered.filter((t) => t.classification === "tick-rule").length;
  const unknownCount = ordered.filter((t) => t.classification === "unknown" || (t.side as string) === "unknown").length;

  const classified = ordered.filter((t) => t.side === "buy" || t.side === "sell");
  const buyTrades = classified.filter((t) => t.side === "buy");
  const sellTrades = classified.filter((t) => t.side === "sell");
  const buyVol = buyTrades.reduce((s, t) => s + t.quantity, 0);
  const sellVol = sellTrades.reduce((s, t) => s + t.quantity, 0);
  const clsVol = buyVol + sellVol;

  const spanMs = Math.max(ordered[total - 1]!.timestamp - ordered[0]!.timestamp, 1_000);
  const tradesPerMin = Number(((total / spanMs) * 60_000).toFixed(1));

  // Split into early half vs recent half
  const half = Math.max(1, Math.floor(total / 2));
  const early = ordered.slice(0, half);
  const recent = ordered.slice(half);
  const earlyVol = early.reduce((s, t) => s + t.quantity, 0) || 1;
  const recentVol = recent.reduce((s, t) => s + t.quantity, 0);
  const volumeChangeRatePct = Number((((recentVol - earlyVol) / earlyVol) * 100).toFixed(1));
  const tradeCountChangeRatePct = Number((((recent.length - early.length) / Math.max(early.length, 1)) * 100).toFixed(1));

  // Delta & Imbalance (excluding unknown-direction prints)
  const earlyDelta = early.reduce((s, t) => s + (t.side === "buy" ? t.quantity : t.side === "sell" ? -t.quantity : 0), 0);
  const recentDelta = recent.reduce((s, t) => s + (t.side === "buy" ? t.quantity : t.side === "sell" ? -t.quantity : 0), 0);
  const volumeDelta = Number((buyVol - sellVol).toFixed(2));
  const deltaAcceleration = Number((recentDelta - earlyDelta).toFixed(2));

  const firstPx = ordered[0]!.price;
  const lastPx = ordered[total - 1]!.price;
  const priceMovePct = ((lastPx - firstPx) / Math.max(firstPx, 1e-6)) * 100;
  const deltaRatio = clsVol > 0 ? volumeDelta / clsVol : 0;

  let deltaTrend: DeltaImbalanceReport["deltaTrend"] = "FLAT";
  if (earlyDelta < 0 && recentDelta > 0) deltaTrend = "REVERSAL_UP";
  else if (earlyDelta > 0 && recentDelta < 0) deltaTrend = "REVERSAL_DOWN";
  else if (recentDelta > 0 && recentDelta > earlyDelta) deltaTrend = "ACCELERATING_UP";
  else if (recentDelta > 0) deltaTrend = "DECELERATING_UP";
  else if (recentDelta < 0 && recentDelta < earlyDelta) deltaTrend = "ACCELERATING_DOWN";
  else if (recentDelta < 0) deltaTrend = "DECELERATING_DOWN";

  const deltaDivergence: DeltaImbalanceReport["deltaDivergence"] =
    priceMovePct <= -0.15 && deltaRatio >= 0.15
      ? "BULLISH"
      : priceMovePct >= 0.15 && deltaRatio <= -0.15
        ? "BEARISH"
        : "NONE";

  const deltaSpike = Math.abs(deltaRatio) >= 0.45 && Math.abs(recentDelta) >= Math.abs(earlyDelta) * 1.8;
  const deltaExhaustion =
    (deltaTrend === "DECELERATING_UP" && priceMovePct > 0.4) ||
    (deltaTrend === "DECELERATING_DOWN" && priceMovePct < -0.4);

  // Exact 6 Market-State Interpretations (Section #3)
  let marketState: DeltaMarketState = "NEUTRAL";
  let marketStateAr = "تدفق متوازن";
  let marketStateEn = "Balanced flow";
  const flatPx = Math.abs(priceMovePct) <= 0.12;
  if (clsVol <= 0) {
    marketState = "UNAVAILABLE";
    marketStateAr = "كل الصفقات غير محددة الاتجاه";
    marketStateEn = "All trades unclassified";
  } else if (flatPx && deltaRatio >= 0.2) {
    marketState = "FLAT_DELTA_POS";
    marketStateAr = "Delta إيجابية قوية + سعر ثابت ← احتمال وجود امتصاص بيع عند المقاومة";
    marketStateEn = "Strong positive Delta + flat price — possible passive sell absorption";
  } else if (flatPx && deltaRatio <= -0.2) {
    marketState = "FLAT_DELTA_NEG";
    marketStateAr = "Delta سلبية قوية + سعر ثابت ← احتمال وجود مشترٍ يستوعب البيع";
    marketStateEn = "Strong negative Delta + flat price — possible passive buyer absorption";
  } else if (priceMovePct > 0.12 && deltaRatio >= 0.1) {
    marketState = "PRICE_UP_DELTA_POS";
    marketStateAr = "سعر يرتفع + Delta إيجابية ← توافق بين السعر والشراء";
    marketStateEn = "Price up + positive Delta — aligned buying";
  } else if (priceMovePct > 0.12 && deltaRatio <= -0.1) {
    marketState = "PRICE_UP_DELTA_NEG";
    marketStateAr = "سعر يرتفع + Delta سلبية ← احتمال صعود غير مدعوم";
    marketStateEn = "Price up + negative Delta — potentially unsupported rally";
  } else if (priceMovePct < -0.12 && deltaRatio >= 0.1) {
    marketState = "PRICE_DOWN_DELTA_POS";
    marketStateAr = "سعر يهبط + Delta إيجابية ← احتمال امتصاص البيع أو تجميع";
    marketStateEn = "Price down + positive Delta — possible buy absorption / accumulation";
  } else if (priceMovePct < -0.12 && deltaRatio <= -0.1) {
    marketState = "PRICE_DOWN_DELTA_NEG";
    marketStateAr = "سعر يهبط + Delta سلبية ← ضغط بيع مؤكد";
    marketStateEn = "Price down + negative Delta — confirmed selling pressure";
  }

  // --- Institutional Large Trade Engine (Section #4) ---
  const sizes = ordered.map((t) => t.quantity);
  const avgSz = sizes.reduce((a, b) => a + b, 0) / total;
  const medSz = median(sizes);
  // Anchor primarily to robust median so a wave of large prints doesn't inflate its own threshold
  const largeThreshold = Math.max(medSz * 3.5, Math.min(avgSz * 2.2, medSz * 6.0));
  const largePrints = ordered.filter((t) => t.quantity >= largeThreshold);
  const largeBuys = largePrints.filter((t) => t.side === "buy");
  const largeSells = largePrints.filter((t) => t.side === "sell");
  const largeUnknown = largePrints.filter((t) => (t.side as string) === "unknown");

  // Detect waves: consecutive large prints within 10s of each other (avoids single-outlier false signal)
  let waves = 0;
  let inWave = false;
  for (let i = 1; i < largePrints.length; i++) {
    if (largePrints[i]!.timestamp - largePrints[i - 1]!.timestamp <= 10_000) {
      if (!inWave) {
        waves++;
        inWave = true;
      }
    } else {
      inWave = false;
    }
  }
  const isSingleOutlierOnly = largePrints.length === 1;
  const repeatedLargeBuying = largeBuys.length >= 2 && largeBuys.length > largeSells.length;
  const repeatedLargeSelling = largeSells.length >= 2 && largeSells.length > largeBuys.length;

  // Institutional Activity Score (0..100): rewards repetition & waves, suppresses single outlier!
  let instScore = 0;
  if (largePrints.length > 0) {
    const repScore = isSingleOutlierOnly ? 12 : clamp(largePrints.length * 14, 0, 50);
    const waveBonus = Math.min(25, waves * 12);
    const directionalBonus = repeatedLargeBuying || repeatedLargeSelling ? 15 : 0;
    const velocityBonus = tradesPerMin >= 20 ? 10 : 0;
    instScore = Math.round(clamp(repScore + waveBonus + directionalBonus + velocityBonus, 0, 100));
  }

  const instSummaryAr = isSingleOutlierOnly
    ? "صفقة كبيرة منفردة فقط (مستبعدة كإشارة مؤسسية مؤكدة)"
    : repeatedLargeBuying
      ? `نشاط شراء كبير متكرر (${largeBuys.length} صفقة · ${waves} موجات)`
      : repeatedLargeSelling
        ? `نشاط بيع كبير متكرر (${largeSells.length} صفقة · ${waves} موجات)`
        : largePrints.length > 0
          ? `صفقات كبيرة متوازنة (${largePrints.length})`
          : "لا صفقات كبيرة غير معتادة حالياً";

  return {
    available: true,
    totalTrades: total,
    dedupedRemoved: removed,
    bidAskCount,
    tickRuleCount,
    unknownCount,
    quoteClassifiedPct: Number(((bidAskCount / total) * 100).toFixed(1)),
    tickRulePct: Number(((tickRuleCount / total) * 100).toFixed(1)),
    unknownPct: Number(((unknownCount / total) * 100).toFixed(1)),
    buyCount: buyTrades.length,
    sellCount: sellTrades.length,
    tradesPerMin,
    volumeChangeRatePct,
    tradeCountChangeRatePct,
    delta: {
      available: clsVol > 0,
      volumeDelta,
      cvd: volumeDelta,
      deltaAcceleration,
      deltaTrend,
      deltaDivergence,
      deltaSpike,
      deltaExhaustion,
      aggressiveBuyRatio: clsVol > 0 ? Number(((buyVol / clsVol) * 100).toFixed(1)) : null,
      aggressiveSellRatio: clsVol > 0 ? Number(((sellVol / clsVol) * 100).toFixed(1)) : null,
      buySellRatio: sellVol > 0 ? Number((buyVol / sellVol).toFixed(2)) : buyVol > 0 ? 99 : null,
      marketState,
      marketStateAr,
      marketStateEn,
    },
    largeTrades: {
      available: true,
      avgTradeSize: Number(avgSz.toFixed(1)),
      medianTradeSize: Number(medSz.toFixed(1)),
      largeThreshold: Number(largeThreshold.toFixed(1)),
      largeBuyCount: largeBuys.length,
      largeSellCount: largeSells.length,
      largeUnknownCount: largeUnknown.length,
      largeTradeWaves: waves,
      isSingleOutlierOnly,
      repeatedLargeBuying,
      repeatedLargeSelling,
      institutionalActivityScore: instScore,
      summaryAr: instSummaryAr,
    },
  };
}
