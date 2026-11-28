// ============================================================
// STOCK ORDER FLOW 4.0 — Institutional Scoring, Early Accumulation,
// Opportunity Timing, Targets 1-6 Plan, & 7-State Smart Alert Engine.
//
// Strictly NO synthetic order book or fake liquidity.
// When real Time & Sales / Bid-Ask are unavailable, trade-level
// factors are explicitly marked UNAVAILABLE and score is normalized
// across legitimate OHLCV/volume factors only.
// ============================================================

import type { SeedBar } from "@/lib/engine/historySeed";
import type { NormalizedTrade } from "@/lib/types/market";
import {
  detectUsMarketSession,
  evaluateDataConfidence,
  type DataConfidenceReport,
  type DataFeedMode,
  type MarketSessionInfo,
} from "@/lib/engine/v4/dataQuality";
import { analyzeTradeIntelligence, type TradeIntelligenceReport } from "@/lib/engine/v4/tradeIntelligence";
import { analyzeInstitutionalSuite, type InstitutionalSuiteReport } from "@/lib/engine/v4/institutionalEngines";

export type Timing40 =
  | "EARLY"
  | "PRE-BREAKOUT"
  | "BREAKOUT"
  | "BUILDING"
  | "LATE"
  | "WEAKNESS"
  | "WATCH";

export type Grade40 = "A+" | "A" | "B" | "C" | "EXCLUDED";
export type Direction40 = "CALL" | "PUT" | "WAIT";

export type AlertState40 =
  | "NORMAL"
  | "WATCH"
  | "EARLY_WATCH"
  | "OPPORTUNITY"
  | "BREAKOUT"
  | "RISK"
  | "EXIT_CANCEL";

export const ALERT_STATE_LABELS: Record<AlertState40, { ar: string; en: string }> = {
  NORMAL: { ar: "لا تنبيه", en: "Normal" },
  WATCH: { ar: "مراقبة — بداية نشاط", en: "Watch" },
  EARLY_WATCH: { ar: "Early Watch — تجميع مبكر", en: "Early Watch" },
  OPPORTUNITY: { ar: "Opportunity Alert — فرصة قوية", en: "Opportunity Alert" },
  BREAKOUT: { ar: "Breakout Alert — تأكيد اختراق", en: "Breakout Alert" },
  RISK: { ar: "Risk Alert — ضغط بيع", en: "Risk Alert" },
  EXIT_CANCEL: { ar: "Exit / Cancel — إلغاء الشروط", en: "Exit / Cancel" },
};

export interface ScoreWeights40 {
  orderFlowPressure: number;
  volumeAbnormality: number;
  deltaStrength: number;
  accumulationDetection: number;
  momentumAcceleration: number;
  technicalStructure: number;
  liquidityConditions: number;
  entryTiming: number;
  riskReward: number;
}

export const DEFAULT_WEIGHTS_40: ScoreWeights40 = {
  orderFlowPressure: 20,
  volumeAbnormality: 15,
  deltaStrength: 15,
  accumulationDetection: 15,
  momentumAcceleration: 10,
  technicalStructure: 10,
  liquidityConditions: 5,
  entryTiming: 5,
  riskReward: 5,
};

export interface AccumulationCheckItem {
  key: string;
  available: boolean;
  hit: boolean;
  status: "HIT" | "MISS" | "UNAVAILABLE";
  ar: string;
  en: string;
}

export interface RealTradeSummaryInput {
  bidAskCount: number;
  tickRuleCount: number;
  unknownCount: number;
  buyVolume: number;
  sellVolume: number;
  unknownVolume: number;
  largeBuyBlocks: number;
  largeSellBlocks: number;
  deltaImproving: boolean;
  deltaDeteriorating: boolean;
  hasRealBidAskSizes?: boolean;
  bidSize?: number;
  askSize?: number;
}

export interface EntryGateResult {
  allowed: boolean;
  blockedReasonsAr: string[];
}

export interface Opportunity40Report {
  score: number;
  /** Explicit alias separating analytical Signal Strength from Data Confidence. */
  signalStrength: number;
  dataConfidence: DataConfidenceReport;
  sessionInfo: MarketSessionInfo;
  entryGate: EntryGateResult;
  institutional: InstitutionalSuiteReport;
  tradeIntel: TradeIntelligenceReport;
  priorityRank: number;
  grade: Grade40;
  gradeAr: string;
  direction: Direction40;
  timing: Timing40;
  timingAr: string;
  signalTag: string;
  excluded: boolean;
  latePenalty: number;
  scoreBasis: "FULL_ORDER_FLOW" | "OHLCV_ONLY_NO_TS";
  confidence: number;
  confidenceNoteAr: string;
  rvol: number;
  velocityMult: number;
  flowLabel: string;
  flowLabelAr: string;
  hasRealTrades: boolean;
  hasRealOrderBook: boolean;
  tradeClassification: {
    method: "BID_ASK" | "MIXED_BID_ASK_TICK" | "TICK_RULE" | "UNCLASSIFIED_ONLY" | "NO_TRADES_OHLCV_ONLY";
    bidAskCount: number;
    tickRuleCount: number;
    unknownCount: number;
    buyPct: number | null;
    sellPct: number | null;
  };
  accumulation: {
    score: number;
    isEarlyAccumulation: boolean;
    isDistribution: boolean;
    stage: string;
    stageAr: string;
    signalsHit: number;
    signalsAvailable: number;
    signalsTotal: number;
    distanceToResistancePct: number | null;
    checklist: AccumulationCheckItem[];
  };
  factorPcts: Record<keyof ScoreWeights40, number | null>;
  scoreBreakdown: Record<keyof ScoreWeights40, number | null>;
  effectiveWeights: Record<keyof ScoreWeights40, number>;
  plan: {
    entryZone: [number, number] | null;
    stopLoss: number | null;
    targets: number[]; // Targets 1–6
    riskPerShare: number | null;
    riskPct: number | null;
    riskReward: number | null;
    entryPosition: "IN_ZONE" | "BELOW_ZONE" | "ABOVE_ZONE" | "WAIT";
    support: number;
    resistance: number;
    atr: number;
  };
  reasonsAr: string[];
  reasonsEn: string[];
  alertState: AlertState40;
  alertStateAr: string;
}

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

function ema(vals: number[], n: number): number | null {
  if (vals.length < n) return null;
  const k = 2 / (n + 1);
  let e = vals.slice(0, n).reduce((a, b) => a + b, 0) / n;
  for (let i = n; i < vals.length; i++) e = vals[i]! * k + e * (1 - k);
  return e;
}

function calcRsi(closes: number[], n = 14): number {
  if (closes.length < n + 1) return 50;
  let g = 0;
  let l = 0;
  for (let i = closes.length - n; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) g += d;
    else l += -d;
  }
  const ag = g / n;
  const al = l / n;
  if (al === 0) return 100;
  return Number((100 - 100 / (1 + ag / al)).toFixed(1));
}

function calcAtr(bars: SeedBar[], n = 14): number {
  if (bars.length < 2) return bars[0] ? Math.max(bars[0].close * 0.015, 0.01) : 1;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]!;
    const p = bars[i - 1]!;
    trs.push(Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)));
  }
  const seg = trs.slice(-n);
  const avg = seg.reduce((a, b) => a + b, 0) / Math.max(seg.length, 1);
  return Math.max(avg, bars[bars.length - 1]!.close * 0.005, 0.01);
}

const ACTIVE_ALERT_STATES = new Set<AlertState40>(["EARLY_WATCH", "OPPORTUNITY", "BREAKOUT"]);

export function classifyAlertState40(
  report: Pick<Opportunity40Report, "score" | "direction" | "timing" | "rvol" | "accumulation" | "tradeClassification">,
  prevState?: AlertState40 | null,
): AlertState40 {
  const sellPct = report.tradeClassification.sellPct;
  if (
    (report.direction === "PUT" && report.score >= 65) ||
    (sellPct !== null && sellPct >= 65) ||
    report.accumulation.isDistribution
  ) {
    return "RISK";
  }
  if (report.direction === "CALL" && report.timing === "BREAKOUT" && report.score >= 75) {
    return "BREAKOUT";
  }
  if (report.direction === "CALL" && report.score >= 78 && report.timing !== "LATE") {
    return "OPPORTUNITY";
  }
  if (
    report.accumulation.isEarlyAccumulation ||
    (report.direction === "CALL" && (report.timing === "EARLY" || report.timing === "PRE-BREAKOUT") && report.score >= 65)
  ) {
    return "EARLY_WATCH";
  }
  if (prevState && ACTIVE_ALERT_STATES.has(prevState) && (report.direction === "WAIT" || report.score < 58)) {
    return "EXIT_CANCEL";
  }
  if (report.score >= 60 || report.rvol >= 1.5) return "WATCH";
  return "NORMAL";
}

export function evaluateOpportunity40(
  bars: SeedBar[],
  opts?: {
    spot?: number | null;
    weights?: Partial<ScoreWeights40>;
    realTrades?: RealTradeSummaryInput | null;
    rawTrades?: NormalizedTrade[] | null;
    prevAlertState?: AlertState40 | null;
    provider?: string;
    feedMode?: DataFeedMode;
    latencyMs?: number | null;
    recentErrorCount?: number;
    now?: Date;
  },
): Opportunity40Report | null {
  if (bars.length < 22) return null;

  const w: ScoreWeights40 = { ...DEFAULT_WEIGHTS_40, ...(opts?.weights ?? {}) };
  const closes = bars.map((b) => b.close);
  const spot = opts?.spot && opts.spot > 0 ? opts.spot : bars[bars.length - 1]!.close;
  const atr = calcAtr(bars, 14);
  const rsi = calcRsi(closes, 14);

  const sma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const sma50 = closes.slice(-Math.min(50, closes.length)).reduce((a, b) => a + b, 0) / Math.min(50, closes.length);
  const e9 = ema(closes, 9) ?? sma20;
  const e21 = ema(closes, 21) ?? sma20;

  const volBars = bars.filter((b) => b.volume > 0);
  const vSrc = volBars.length >= 6 ? volBars : bars;
  const avg20Vol = vSrc.slice(-20).reduce((a, b) => a + b.volume, 0) / Math.min(20, vSrc.length) || 1;
  const lastVol = vSrc[vSrc.length - 1]!.volume;
  const rvol = Number((lastVol / avg20Vol).toFixed(2));
  const recent5Vol = vSrc.slice(-5).reduce((a, b) => a + b.volume, 0) / Math.min(5, vSrc.length);
  const priorSlice = vSrc.slice(-Math.min(20, vSrc.length), -Math.min(5, vSrc.length - 1));
  const prior15Vol = priorSlice.length ? priorSlice.reduce((a, b) => a + b.volume, 0) / priorSlice.length : avg20Vol;
  const velocityMult = Number((recent5Vol / Math.max(prior15Vol, 1)).toFixed(2));
  const effectiveRvol = Number(Math.max(rvol, velocityMult * 0.9).toFixed(2));

  const ret5 = ((spot / Math.max(bars[bars.length - 6]!.close, 1e-6)) - 1) * 100;
  const ret10 = ((spot / Math.max(bars[bars.length - 11]!.close, 1e-6)) - 1) * 100;
  const h20 = bars.slice(-20);
  const hi20 = Math.max(...h20.map((b) => b.high));
  const lo20 = Math.min(...h20.map((b) => b.low));
  const distResPct = Number((((hi20 - spot) / Math.max(spot, 1e-6)) * 100).toFixed(2));
  const distSupPct = Number((((spot - lo20) / Math.max(spot, 1e-6)) * 100).toFixed(2));

  const h5 = bars.slice(-5);
  const rng5 = ((Math.max(...h5.map((b) => b.high)) - Math.min(...h5.map((b) => b.low))) / Math.max(spot, 1e-6)) * 100;
  const rng20 = ((hi20 - lo20) / Math.max(spot, 1e-6)) * 100;
  const tightBase = rng5 <= Math.max(4.5, rng20 * 0.48);
  const quietExit = velocityMult >= 1.35 && Math.abs(ret10) <= 9.0;

  // OHLCV bar absorption / sweep / close-strength (legitimate bar patterns, never fake L2)
  const lastBar = bars[bars.length - 1]!;
  const barRng = Math.max(lastBar.high - lastBar.low, 1e-6);
  const barBody = Math.abs(lastBar.close - lastBar.open);
  const lowerWick = (Math.min(lastBar.open, lastBar.close) - lastBar.low) / barRng;
  const upperWick = (lastBar.high - Math.max(lastBar.open, lastBar.close)) / barRng;
  const clv = (lastBar.close - lastBar.low) / barRng;
  const buyAbsorption = rvol >= 1.5 && (lowerWick >= 0.38 || clv >= 0.65) && barBody / barRng <= 0.55;
  const sellAbsorption = rvol >= 1.5 && (upperWick >= 0.38 || clv <= 0.35) && barBody / barRng <= 0.55;

  const avgClv5 =
    h5.reduce((s, b) => s + (b.close - b.low) / Math.max(b.high - b.low, 1e-6), 0) / h5.length;
  const strongCloses = avgClv5 >= 0.62;
  const weakCloses = avgClv5 <= 0.38;

  const prior14 = bars.slice(-15, -1);
  const priorHi = Math.max(...prior14.map((b) => b.high));
  const priorLo = Math.min(...prior14.map((b) => b.low));
  const sweepUp =
    (lastBar.high > priorHi && lastBar.close > priorHi && effectiveRvol >= 1.4) ||
    (lastBar.low < priorLo && lastBar.close > priorLo && effectiveRvol >= 1.3);
  const sweepDown =
    (lastBar.low < priorLo && lastBar.close < priorLo && effectiveRvol >= 1.4) ||
    (lastBar.high > priorHi && lastBar.close < priorHi && effectiveRvol >= 1.3);

  // Real trades summary (ONLY when real Time & Sales exist; never fabricated)
  const rt = opts?.realTrades ?? null;
  const totalRealTrades = rt ? rt.bidAskCount + rt.tickRuleCount + rt.unknownCount : 0;
  const hasRealTrades = totalRealTrades > 0 && rt !== null && rt.buyVolume + rt.sellVolume > 0;

  let clsMethod: Opportunity40Report["tradeClassification"]["method"] = "NO_TRADES_OHLCV_ONLY";
  let buyPct: number | null = null;
  let sellPct: number | null = null;
  let deltaRatio: number | null = null;
  let fFlow: number | null = null;
  let fDelta: number | null = null;
  let confidence = 48;
  let confidenceNoteAr = "شموع OHLCV فقط (لا يتوفر Time & Sales ولا دفتر أوامر L2 — لا سيولة اصطناعية)";
  let flowLabel = effectiveRvol >= 1.5 ? "OHLCV Vol Surge" : "OHLCV Only (No T&S)";
  let flowLabelAr = effectiveRvol >= 1.5 ? "نشاط حجم (بدون T&S)" : "OHLCV فقط (بدون T&S)";

  if (hasRealTrades && rt) {
    const clsVol = rt.buyVolume + rt.sellVolume;
    buyPct = Number(((rt.buyVolume / clsVol) * 100).toFixed(1));
    sellPct = Number((100 - buyPct).toFixed(1));
    deltaRatio = (rt.buyVolume - rt.sellVolume) / clsVol;

    const baPct = (rt.bidAskCount / totalRealTrades) * 100;
    const trPct = (rt.tickRuleCount / totalRealTrades) * 100;
    const unPct = (rt.unknownCount / totalRealTrades) * 100;
    clsMethod =
      rt.bidAskCount > 0 && rt.tickRuleCount === 0
        ? "BID_ASK"
        : rt.bidAskCount > 0 && rt.tickRuleCount > 0
          ? "MIXED_BID_ASK_TICK"
          : rt.tickRuleCount > 0
            ? "TICK_RULE"
            : "UNCLASSIFIED_ONLY";

    confidence = Math.round(clamp(0.95 * baPct + 0.72 * trPct + 0.15 * unPct, 20, 96));
    confidenceNoteAr = `Bid/Ask حقيقي ${Math.round(baPct)}% · Tick Rule ${Math.round(trPct)}% · غير محدد ${Math.round(unPct)}%`;

    const dom = Math.max(buyPct, sellPct);
    const largeNet = rt.largeBuyBlocks - rt.largeSellBlocks;
    fFlow = clamp(
      (dom - 42) * 2.1 +
        (buyPct >= sellPct && (buyAbsorption || sweepUp) ? 12 : sellPct > buyPct && (sellAbsorption || sweepDown) ? 12 : 0) +
        (Math.abs(largeNet) >= 2 ? 8 : 0),
    );
    fDelta = clamp(50 + deltaRatio * 110 + (rt.deltaImproving ? 10 : rt.deltaDeteriorating ? -10 : 0));

    if (buyPct >= 66 && deltaRatio >= 0.15) {
      flowLabel = "Strong Buy";
      flowLabelAr = "شراء قوي";
    } else if (buyPct >= 57) {
      flowLabel = "Buy Pressure";
      flowLabelAr = "ضغط شراء";
    } else if (sellPct >= 66 && deltaRatio <= -0.15) {
      flowLabel = "Strong Sell";
      flowLabelAr = "بيع قوي";
    } else if (sellPct >= 57) {
      flowLabel = "Sell Pressure";
      flowLabelAr = "ضغط بيع";
    } else {
      flowLabel = "Balanced";
      flowLabelAr = "متوازن";
    }
  }

  // --- Phase 3: Early Accumulation (9 Criteria, honest UNAVAILABLE when no T&S/L1) ---
  const hasRealQuoteSizes = Boolean(rt?.hasRealBidAskSizes && rt.bidSize && rt.askSize);
  const thinAsk = Boolean(hasRealQuoteSizes && (rt!.bidSize ?? 0) >= (rt!.askSize ?? 1) * 1.4);

  const mkCheck = (
    key: string,
    available: boolean,
    hit: boolean,
    weight: number,
    ar: string,
    en: string,
  ): AccumulationCheckItem & { weight: number } => ({
    key,
    available,
    hit: available ? hit : false,
    status: available ? (hit ? "HIT" : "MISS") : "UNAVAILABLE",
    weight,
    ar,
    en,
  });

  const checksWithW = [
    mkCheck("vol_without_runaway", true, effectiveRvol >= 1.5 && ret5 >= -2 && ret5 <= 5.5, 18, "ارتفاع الحجم دون قفزة سعرية كبيرة", "Volume expansion without runaway price"),
    mkCheck("repeated_large_buys", hasRealTrades, Boolean(rt && rt.largeBuyBlocks >= 2 && rt.largeBuyBlocks > rt.largeSellBlocks), 15, "تكرار صفقات شراء كبيرة (T&S)", "Repeated large buy blocks (T&S)"),
    mkCheck(
      "fading_sell_pressure",
      true,
      (sellPct !== null && sellPct <= 44) || buyAbsorption || (!hasRealTrades && strongCloses),
      13,
      hasRealTrades ? "تراجع ضغط البيع / امتصاص" : "إغلاقات قوية / امتصاص (OHLCV)",
      hasRealTrades ? "Fading sell pressure / absorption" : "Strong closes / OHLCV absorption",
    ),
    mkCheck("tight_consolidation", true, tightBase, 12, "تماسك السعر في نطاق ضيق", "Tight consolidation range"),
    mkCheck("improving_delta", hasRealTrades, Boolean(rt && (rt.deltaImproving || (deltaRatio ?? 0) >= 0.12)), 15, "تحسن Delta التراكمي (T&S)", "Improving Cumulative Delta (T&S)"),
    mkCheck("rising_velocity", true, velocityMult >= 1.4, 10, "تسارع النشاط والحجم", "Rising activity / volume rate"),
    mkCheck("thin_ask_quotes", hasRealQuoteSizes, thinAsk, 5, "انخفاض المعروض أمام السعر (L1 Quotes)", "Thin ask / strong bid size (L1)"),
    mkCheck("approaching_resistance", true, distResPct >= 0.2 && distResPct <= 5.5, 12, `قرب المقاومة (${distResPct.toFixed(1)}%)`, `Approaching resistance (${distResPct.toFixed(1)}%)`),
    mkCheck("quiet_regime_exit", true, quietExit, 10, "خروج من فترة هدوء طويلة", "Emerging from quiet regime"),
  ];

  const availChecks = checksWithW.filter((c) => c.available);
  const availW = availChecks.reduce((a, b) => a + b.weight, 0) || 1;
  const hitW = availChecks.filter((c) => c.hit).reduce((a, b) => a + b.weight, 0);
  let accumScore = (hitW / availW) * 100;
  if (ret5 > 12 || ret10 > 18) accumScore *= 0.45;
  const accumScoreInt = Math.round(clamp(accumScore));
  const hits = availChecks.filter((c) => c.hit).length;

  const bullishConfirm = hasRealTrades && buyPct !== null ? buyPct >= 54 : strongCloses || ret5 >= 0;
  const isEarlyAccum = accumScoreInt >= 58 && hits >= (hasRealTrades ? 4 : 3) && ret5 <= 8 && bullishConfirm;
  const isDistribution = hasRealTrades && sellPct !== null
    ? sellPct >= 58 && effectiveRvol >= 1.4 && ret5 <= 2
    : effectiveRvol >= 1.5 && weakCloses && distSupPct <= 6 && ret5 <= 1;

  const accumStage =
    isEarlyAccum && distResPct <= 3
      ? { en: "PRE-BREAKOUT", ar: "قبل الاختراق" }
      : isEarlyAccum
        ? { en: "EARLY ACCUMULATION", ar: "تجميع مبكر" }
        : accumScoreInt >= 45 && bullishConfirm && ret5 <= 10
          ? { en: "BUILDING", ar: "بناء زخم" }
          : isDistribution
            ? { en: "DISTRIBUTION", ar: "تصريف / ضغط بيع" }
            : { en: "NONE", ar: "عادي" };

  // --- Direction ---
  const bullStruct = spot > sma20 && sma20 >= sma50 * 0.995;
  const bearStruct = spot < sma20 && sma20 <= sma50 * 1.005;
  let direction: Direction40 = "WAIT";
  if (hasRealTrades && buyPct !== null && sellPct !== null) {
    if ((isEarlyAccum || buyPct >= 57) && (bullStruct || spot >= e9 || buyAbsorption)) direction = "CALL";
    else if ((isDistribution || sellPct >= 58) && (bearStruct || spot <= e9 || sellAbsorption)) direction = "PUT";
  } else {
    if ((isEarlyAccum || (bullStruct && ret5 > 0)) && (spot >= e9 || buyAbsorption)) direction = "CALL";
    else if ((isDistribution || (bearStruct && ret5 < 0)) && (spot <= e9 || sellAbsorption)) direction = "PUT";
  }

  // --- Levels & Targets 1-6 Plan (nearby S/R only, never far crash extremes) ---
  const recent8 = bars.slice(-8);
  const nearLows = recent8.map((b) => b.low).filter((l) => spot - l >= 0 && spot - l <= 1.8 * atr);
  const nearHighs = recent8.map((b) => b.high).filter((h) => h - spot >= 0 && h - spot <= 1.8 * atr);
  const support = Number((nearLows.length ? Math.min(...nearLows) : spot - 1.2 * atr).toFixed(2));
  const resistance = Number((nearHighs.length ? Math.max(...nearHighs) : spot + 1.2 * atr).toFixed(2));

  let entryZone: [number, number] | null = null;
  let stopLoss: number | null = null;
  let targets: number[] = [];
  let riskPerShare: number | null = null;
  let riskPct: number | null = null;
  let riskReward: number | null = null;
  let entryPosition: Opportunity40Report["plan"]["entryPosition"] = "WAIT";

  if (direction !== "WAIT") {
    const risk = Math.min(Math.max(atr * 1.15, spot * 0.01), atr * 1.5, spot * 0.06);
    const mults = [1.0, 1.8, 2.6, 3.5, 4.5, 6.0];
    if (direction === "CALL") {
      entryZone = [Number((spot - atr * 0.15).toFixed(2)), Number((spot + atr * 0.25).toFixed(2))];
      let stop = spot - risk;
      if (spot - 2 * atr <= support && support < spot) stop = Math.min(stop, support - atr * 0.15);
      stop = Math.min(stop, spot - atr * 0.55);
      stopLoss = Number(stop.toFixed(2));
      const actualRisk = Math.max(spot - stopLoss, 0.01);
      riskPerShare = Number(actualRisk.toFixed(2));
      riskPct = Number(((actualRisk / spot) * 100).toFixed(2));
      targets = mults.map((m) => Number((spot + actualRisk * m).toFixed(2)));
      riskReward = Number(((targets[1]! - spot) / actualRisk).toFixed(2));
    } else {
      entryZone = [Number((spot - atr * 0.25).toFixed(2)), Number((spot + atr * 0.15).toFixed(2))];
      let stop = spot + risk;
      if (spot < resistance && resistance <= spot + 2 * atr) stop = Math.max(stop, resistance + atr * 0.15);
      stop = Math.max(stop, spot + atr * 0.55);
      stopLoss = Number(stop.toFixed(2));
      const actualRisk = Math.max(stopLoss - spot, 0.01);
      riskPerShare = Number(actualRisk.toFixed(2));
      riskPct = Number(((actualRisk / spot) * 100).toFixed(2));
      targets = mults.map((m) => Number(Math.max(0.01, spot - actualRisk * m).toFixed(2)));
      riskReward = Number(((spot - targets[1]!) / actualRisk).toFixed(2));
    }
    entryPosition = spot >= entryZone[0] && spot <= entryZone[1] ? "IN_ZONE" : spot < entryZone[0] ? "BELOW_ZONE" : "ABOVE_ZONE";
  }

  // --- Opportunity Timing (anti-chase) ---
  const isExtUp = ret5 >= 11 || ret10 >= 18 || (rsi >= 74 && ret10 >= 10 && (spot - sma20) / atr >= 2.2);
  const isExtDn = ret5 <= -11 || ret10 <= -18 || (rsi <= 26 && ret10 <= -10 && (sma20 - spot) / atr >= 2.2);

  let timing: Timing40 = "WATCH";
  let timingAr = "مراقبة";
  if (direction === "CALL") {
    if (isExtUp) {
      timing = "LATE";
      timingAr = "متأخر (ممتد)";
    } else if (accumStage.en === "PRE-BREAKOUT") {
      timing = "PRE-BREAKOUT";
      timingAr = "قبل الاختراق";
    } else if (isEarlyAccum) {
      timing = "EARLY";
      timingAr = "مبكر (تجميع)";
    } else if (sweepUp || (distResPct <= 0.6 && effectiveRvol >= 1.5)) {
      timing = "BREAKOUT";
      timingAr = "اختراق";
    } else if (accumStage.en === "BUILDING") {
      timing = "BUILDING";
      timingAr = "بناء";
    }
  } else if (direction === "PUT") {
    if (isExtDn) {
      timing = "LATE";
      timingAr = "متأخر (ممتد)";
    } else if (isDistribution) {
      timing = "EARLY";
      timingAr = "تصريف مبكر";
    } else if (sweepDown || (distSupPct <= 0.8 && effectiveRvol >= 1.5)) {
      timing = "BREAKOUT";
      timingAr = "كسر دعم";
    } else {
      timing = "WEAKNESS";
      timingAr = "ضغط بيع";
    }
  }

  // --- Phase 4: Exact 100-Point Institutional Score ---
  const fVol = clamp(25 + (effectiveRvol - 0.8) * 34);
  const fAccum = direction === "CALL" ? accumScoreInt : direction === "PUT" ? (isDistribution ? 82 : clamp(55 + Math.abs(Math.min(ret5, 0)) * 3)) : accumScoreInt * 0.6;
  const fMom = clamp(30 + (velocityMult - 0.8) * 35 + ((direction === "CALL" && ret5 > 0) || (direction === "PUT" && ret5 < 0) ? 12 : 0));
  const fTech =
    direction === "CALL"
      ? clamp(45 + (bullStruct ? 25 : 0) + (spot > e9 && e9 > e21 ? 18 : 0) + (rsi >= 48 && rsi <= 68 ? 12 : 0))
      : direction === "PUT"
        ? clamp(45 + (bearStruct ? 25 : 0) + (spot < e9 && e9 < e21 ? 18 : 0) + (rsi >= 32 && rsi <= 52 ? 12 : 0))
        : 42;
  const avgDollarVol = avg20Vol * spot;
  const fLiq = clamp(Math.log10(Math.max(avgDollarVol, 1e5)) * 12 - 20);
  const timingMap: Record<Timing40, number> = {
    EARLY: 96,
    "PRE-BREAKOUT": 94,
    BREAKOUT: 82,
    BUILDING: 72,
    WEAKNESS: 68,
    WATCH: 48,
    LATE: 15,
  };
  const fTiming = timingMap[timing];
  const fRr = riskReward ? clamp(riskReward * 40) : 35;

  const factorPcts: Record<keyof ScoreWeights40, number | null> = {
    orderFlowPressure: fFlow !== null ? Number(fFlow.toFixed(1)) : null,
    volumeAbnormality: Number(fVol.toFixed(1)),
    deltaStrength: fDelta !== null ? Number((direction === "PUT" ? 100 - fDelta : fDelta).toFixed(1)) : null,
    accumulationDetection: Number(fAccum.toFixed(1)),
    momentumAcceleration: Number(fMom.toFixed(1)),
    technicalStructure: Number(fTech.toFixed(1)),
    liquidityConditions: Number(fLiq.toFixed(1)),
    entryTiming: Number(fTiming.toFixed(1)),
    riskReward: Number(fRr.toFixed(1)),
  };

  const keys = Object.keys(DEFAULT_WEIGHTS_40) as Array<keyof ScoreWeights40>;
  const availWeightSum = keys.reduce((s, k) => s + (factorPcts[k] !== null ? w[k] : 0), 0) || 100;
  const scoreBreakdown = {} as Record<keyof ScoreWeights40, number | null>;
  const effectiveWeights = {} as Record<keyof ScoreWeights40, number>;
  let total = 0;
  for (const k of keys) {
    const fp = factorPcts[k];
    if (fp === null) {
      scoreBreakdown[k] = null;
      effectiveWeights[k] = 0;
    } else {
      const ew = Number((w[k] * (100 / availWeightSum)).toFixed(2));
      effectiveWeights[k] = ew;
      const contrib = Number(((fp / 100) * ew).toFixed(2));
      scoreBreakdown[k] = contrib;
      total += contrib;
    }
  }

  let latePenalty = 0;
  if (timing === "LATE") {
    latePenalty = 14;
    total -= latePenalty;
  }
  if (direction === "WAIT") total = Math.min(total, 59);

  const score = Math.round(clamp(total, 0, 100));
  const grade: Grade40 = score >= 90 ? "A+" : score >= 80 ? "A" : score >= 70 ? "B" : score >= 60 ? "C" : "EXCLUDED";
  const gradeAr =
    grade === "A+" ? "فرصة استثنائية" : grade === "A" ? "فرصة قوية" : grade === "B" ? "فرصة جيدة" : grade === "C" ? "مراقبة" : "استبعاد";

  const signalTag =
    direction === "PUT" && score >= 60
      ? timing === "EARLY" || timing === "BREAKOUT"
        ? `${grade} ${timing}`
        : "SELL PRESSURE"
      : grade === "EXCLUDED"
        ? direction === "PUT"
          ? "SELL PRESSURE"
          : "EXCLUDED"
        : `${grade} ${timing}`;

  const timingBonus: Record<Timing40, number> = {
    EARLY: 8,
    "PRE-BREAKOUT": 7,
    BREAKOUT: 4,
    BUILDING: 2,
    WEAKNESS: 1,
    WATCH: 0,
    LATE: -12,
  };
  const priorityRank = score + timingBonus[timing];

  const reasonsAr: string[] = [];
  const reasonsEn: string[] = [];
  if (!hasRealTrades) {
    reasonsAr.push("تقييم OHLCV فقط — لا يوجد T&S أو دفتر أوامر اصطناعي");
    reasonsEn.push("OHLCV-only score — no T&S or synthetic order book");
  }
  if (isEarlyAccum) {
    reasonsAr.push(`تجميع مبكر (${hits}/${availChecks.length} متاح)`);
    reasonsEn.push(`Early accumulation (${hits}/${availChecks.length} available)`);
  }
  if (effectiveRvol >= 1.5) {
    reasonsAr.push(`حجم غير طبيعي ${effectiveRvol}×`);
    reasonsEn.push(`Abnormal volume ${effectiveRvol}×`);
  }
  if (buyAbsorption) {
    reasonsAr.push("امتصاص بيع على الشموع");
    reasonsEn.push("Bar buy absorption");
  }
  if (timing === "LATE") {
    reasonsAr.push("تحذير: حركة ممتدة (إشارة متأخرة)");
    reasonsEn.push("Warning: extended move (LATE)");
  }

  const partial = {
    score,
    direction,
    timing,
    rvol: effectiveRvol,
    accumulation: {
      score: accumScoreInt,
      isEarlyAccumulation: isEarlyAccum,
      isDistribution,
      stage: accumStage.en,
      stageAr: accumStage.ar,
      signalsHit: hits,
      signalsAvailable: availChecks.length,
      signalsTotal: checksWithW.length,
      distanceToResistancePct: distResPct,
      checklist: checksWithW.map(({ weight: _w, ...rest }) => rest),
    },
    tradeClassification: {
      method: clsMethod,
      bidAskCount: rt?.bidAskCount ?? 0,
      tickRuleCount: rt?.tickRuleCount ?? 0,
      unknownCount: rt?.unknownCount ?? 0,
      buyPct,
      sellPct,
    },
  };
  const alertState = classifyAlertState40(partial, opts?.prevAlertState);

  // --- Batch A: Independent v4 Engines + Separated Data Confidence + Hard Entry Gates ---
  const sessionInfo = detectUsMarketSession(opts?.now);
  const tradeIntel = analyzeTradeIntelligence(opts?.rawTrades ?? []);
  const institutional = analyzeInstitutionalSuite(bars, {
    spot,
    atr,
    rvol: effectiveRvol,
    velocityMult,
    isEarlyAccum,
    accumScore: accumScoreInt,
    ret5,
    ret10,
    tradeIntel,
  });

  const feedMode: DataFeedMode =
    opts?.feedMode ?? (sessionInfo.window === "CLOSED" ? "HISTORICAL" : hasRealTrades ? "LIVE" : "DELAYED");
  const quoteClsPct =
    tradeIntel.available
      ? tradeIntel.quoteClassifiedPct
      : totalRealTrades > 0 && rt
        ? (rt.bidAskCount / totalRealTrades) * 100
        : 0;
  const unkPct =
    tradeIntel.available
      ? tradeIntel.unknownPct
      : totalRealTrades > 0 && rt
        ? (rt.unknownCount / totalRealTrades) * 100
        : 0;
  const dataConfidence = evaluateDataConfidence({
    provider: opts?.provider ?? (hasRealTrades ? "realtime-feed" : "yahoo-ohlcv"),
    feedMode,
    hasRealTrades: hasRealTrades || tradeIntel.available,
    hasRealQuotes: Boolean(rt?.hasRealBidAskSizes || quoteClsPct > 0),
    hasL2: false,
    quoteClassifiedPct: quoteClsPct,
    unknownTradePct: unkPct,
    latencyMs: opts?.latencyMs ?? null,
    barCount: bars.length,
    expectedBars: 60,
    staleAgeMs: 0,
    recentErrorCount: opts?.recentErrorCount ?? 0,
    duplicateCount: tradeIntel.dedupedRemoved,
  });

  // Mandatory Hard Entry Gates (Section #12): high score alone never allows blind entry
  const blockedReasonsAr: string[] = [];
  if (direction === "WAIT") blockedReasonsAr.push("لا يوجد اتجاه دخول مؤكد (WAIT)");
  if (dataConfidence.score < 38) blockedReasonsAr.push(`جودة البيانات منخفضة (${dataConfidence.score}/100)`);
  if (avgDollarVol < 2_000_000) blockedReasonsAr.push("سيولة السهم اليومية ضعيفة");
  if (stopLoss === null) blockedReasonsAr.push("لا يوجد وقف خسارة منطقي");
  if (riskReward !== null && riskReward < 1.4) blockedReasonsAr.push(`عائد/مخاطرة ضعيف (RR ${riskReward})`);
  if (direction === "CALL" && (institutional.distribution.level === "INSTITUTIONAL_SELL" || institutional.distribution.level === "STRUCTURAL_BREAK")) {
    blockedReasonsAr.push(`إشارة توزيع/بيع معاكسة (${institutional.distribution.badge})`);
  }
  if (timing === "LATE" || institutional.preWaveStage.stage >= 6) {
    blockedReasonsAr.push(`توقيت متأخر (${institutional.preWaveStage.labelAr})`);
  }
  const entryGate: EntryGateResult = {
    allowed: blockedReasonsAr.length === 0 && score >= 60,
    blockedReasonsAr,
  };

  return {
    ...partial,
    signalStrength: score,
    dataConfidence,
    sessionInfo,
    entryGate,
    institutional,
    tradeIntel,
    priorityRank,
    grade,
    gradeAr,
    timingAr,
    signalTag,
    excluded: score < 60,
    latePenalty,
    scoreBasis: hasRealTrades ? "FULL_ORDER_FLOW" : "OHLCV_ONLY_NO_TS",
    confidence,
    confidenceNoteAr,
    velocityMult,
    flowLabel,
    flowLabelAr,
    hasRealTrades,
    hasRealOrderBook: false,
    factorPcts,
    scoreBreakdown,
    effectiveWeights,
    plan: {
      entryZone,
      stopLoss,
      targets,
      riskPerShare,
      riskPct,
      riskReward,
      entryPosition,
      support,
      resistance,
      atr: Number(atr.toFixed(2)),
    },
    reasonsAr,
    reasonsEn,
    alertState,
    alertStateAr: ALERT_STATE_LABELS[alertState].ar,
  };
}
