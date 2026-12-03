/**
 * Phase 5.0 / 5.1 scoring. All scores are 0..100 internal rankings — NOT
 * probabilities of profit. Each score keeps its own factors so the UI can show
 * why; Contract Quality and Trap Risk are never merged into signal strength.
 */
import type { ContractMetrics } from "./metrics";
import type { OptionRight } from "./types";

export interface ScoreFactor {
  name: string;
  weight: number;
  /** 0..1 contribution before weighting. */
  value: number;
  available: boolean;
  note: string;
}

export interface Scored {
  score: number;
  factors: ScoreFactor[];
  caps: string[];
}

const c01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const lin = (v: number | null | undefined, lo: number, hi: number) => (v === null || v === undefined ? 0 : c01((v - lo) / (hi - lo)));
const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "n/a" : v.toFixed(d));

// ───────────────────────── Weights ─────────────────────────

export const DEFAULT_WHALE_WEIGHTS = {
  largeTradeSize: 20,
  volumeAnomaly: 15,
  repeatedBuyActivity: 15,
  askSideExecution: 10,
  volumeOpenInterest: 10,
  contractPriceBehavior: 5,
  underlyingMovement: 10,
  underlyingOrderFlow: 5,
  liquiditySpread: 5,
  ivBehavior: 5,
} as const;
export type WhaleWeights = Record<keyof typeof DEFAULT_WHALE_WEIGHTS, number>;

export const DEFAULT_EARLY_WEIGHTS = {
  firstUnusualActivity: 12,
  dormantAwakening: 10,
  largeTrade: 10,
  repeatedActivity: 10,
  volumeAcceleration: 12,
  premiumAcceleration: 10,
  priceStillLow: 14,
  underlyingConfirmation: 10,
  spreadImprovement: 6,
  noExhaustion: 6,
} as const;
export type EarlyWeights = Record<keyof typeof DEFAULT_EARLY_WEIGHTS, number>;

/** Throws if weights do not sum to exactly 100 (spec §21). */
export function assertWeightsSum100(weights: Record<string, number>, label = "weights"): void {
  const values = Object.values(weights);
  if (values.some((w) => !Number.isFinite(w) || w < 0)) throw new Error(`${label}: weights must be non-negative numbers`);
  const sum = values.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 100) > 1e-9) throw new Error(`${label}: weights sum to ${sum}, expected 100`);
}

function combine(factors: ScoreFactor[]): number {
  return factors.reduce((s, f) => s + (f.available ? f.value : 0) * f.weight, 0);
}

// ─────────────────── Underlying confirmation ───────────────────

export type ConfirmationLevel = "No Confirmation" | "Weak Confirmation" | "Moderate Confirmation" | "Strong Confirmation";

export interface UnderlyingConfirmation {
  level: ConfirmationLevel;
  score: number;
  available: boolean;
  reasons: string[];
}

export function underlyingConfirmation(m: ContractMetrics, right: OptionRight): UnderlyingConfirmation {
  const u = m.underlying;
  if (!u || u.price === null) return { level: "No Confirmation", score: 0, available: false, reasons: ["No live underlying data"] };
  const dir = right === "call" ? 1 : -1;
  const reasons: string[] = [];
  let pts = 0, max = 0;
  const add = (cond: boolean, w: number, reason: string) => { max += w; if (cond) { pts += w; reasons.push(reason); } };
  add((u.changePct ?? 0) * dir > 0.3, 20, right === "call" ? "Underlying up on the day" : "Underlying down on the day");
  add(u.relativeVolume >= 1.5, 15, `Underlying relative volume ${fmt(u.relativeVolume, 2)}×`);
  if (u.flow) {
    add(u.flow.imbalance60 * dir >= 0.15, 15, right === "call" ? "Positive 1m equity delta" : "Negative 1m equity delta");
    add(u.flow.imbalance300 * dir >= 0.1, 15, right === "call" ? "Sustained 5m buy flow" : "Sustained 5m sell flow");
    const accState = right === "call" ? u.flow.accumulation : u.flow.distribution;
    add(accState !== "NONE", 15, right === "call" ? `Accumulation ${accState}` : `Distribution ${accState}`);
    add(right === "call" ? u.flow.largeBuys > u.flow.largeSells : u.flow.largeSells > u.flow.largeBuys, 10, "Large equity prints aligned");
  } else {
    max += 55;
    reasons.push("No live equity order flow (flow factors unavailable)");
  }
  if (u.mtf) {
    const want = right === "call" ? "BULLISH" : "BEARISH";
    add(u.mtf.bias === want && u.mtf.alignmentScore >= 60, 12, `Multi-timeframe ${u.mtf.bias.toLowerCase()} (${u.mtf.alignmentScore}% aligned)`);
  } else { max += 12; }
  if (u.sector && u.sector.rsVsSector !== null) {
    add(u.sector.rsVsSector * dir >= 0.5, 6, `${right === "call" ? "Stronger" : "Weaker"} than sector ${u.sector.etf} by ${Math.abs(u.sector.rsVsSector).toFixed(1)} pts`);
  } else { max += 6; }
  if (right === "call" && u.resistance && u.price) add(u.price >= u.resistance * 0.995, 10, "At/through resistance");
  else if (right === "put" && u.support && u.price) add(u.price <= u.support * 1.005, 10, "At/through support");
  else max += 10;
  const score = Math.round((pts / Math.max(1, max)) * 100);
  const level: ConfirmationLevel = score >= 65 ? "Strong Confirmation" : score >= 40 ? "Moderate Confirmation" : score >= 20 ? "Weak Confirmation" : "No Confirmation";
  return { level, score, available: true, reasons };
}

// ───────────────────────── Event risk ─────────────────────────

/** Earnings scheduled before this contract expires (IV usually collapses after the report). */
export function earningsBeforeExpiry(m: ContractMetrics): { before: boolean; daysUntil: number | null } {
  const e = m.underlying?.earningsAt ?? null;
  if (e === null || e === undefined) return { before: false, daysUntil: null };
  const daysUntil = (e - m.now) / 86_400_000;
  return { before: daysUntil >= -0.5 && daysUntil <= m.dte + 0.5, daysUntil };
}

// ───────────────────────── Whale Score ─────────────────────────

export function whaleScore(m: ContractMetrics, right: OptionRight, weights: WhaleWeights = DEFAULT_WHALE_WEIGHTS): Scored {
  assertWeightsSum100(weights, "Whale Score");
  const uc = underlyingConfirmation(m, right);
  const dir = right === "call" ? 1 : -1;
  const f: ScoreFactor[] = [
    { name: "Large Trade Size", weight: weights.largeTradeSize, available: m.tradeLevel,
      value: c01(lin(m.maxRelToMedian15m, 2, 10) * 0.6 + lin(m.largestPrintPremium15m, 2_000, 50_000) * 0.4),
      note: m.tradeLevel ? `largest ${fmt(m.maxRelToMedian15m)}× median, $${Math.round(m.largestPrintPremium15m).toLocaleString("en-US")} premium` : "trade-level prints unavailable" },
    { name: "Volume Anomaly", weight: weights.volumeAnomaly, available: m.benchmarkWarm || m.windows[300].volume > 0,
      value: lin(Math.log2(Math.max(1, m.volumeRatio5m)), 1, 4), note: `${fmt(m.volumeRatio5m)}× contract baseline (5m)` },
    { name: "Repeated Buy Activity", weight: weights.repeatedBuyActivity, available: m.tradeLevel,
      value: c01(lin(m.largeBuys15m, 1, 5) * 0.6 + lin(m.repeatedLargeBuyRun, 1, 4) * 0.4), note: `${m.largeBuys15m} large ask-side prints (15m)` },
    { name: "Ask-Side Execution", weight: weights.askSideExecution, available: m.askSideShare15m !== null,
      value: lin(m.askSideShare15m, 0.5, 0.85) * c01(m.quoteClassifiedShare15m / 0.6), note: m.askSideShare15m === null ? "no quote-classified prints" : `${fmt((m.askSideShare15m) * 100, 0)}% at/near ask` },
    { name: "Volume / Open Interest", weight: weights.volumeOpenInterest, available: m.volOi !== null,
      value: lin(m.volOi, 0.3, 2), note: m.volOi === null ? "OI unavailable" : `Vol/OI ${fmt(m.volOi, 2)}` },
    { name: "Contract Price Behavior", weight: weights.contractPriceBehavior, available: m.priceChange15mPct !== null,
      value: m.priceChange15mPct === null ? 0 : m.priceChange15mPct < -5 ? 0 : m.priceChange15mPct > 100 ? 0.4 : lin(m.priceChange15mPct, -5, 25),
      note: `premium ${fmt(m.priceChange15mPct)}% (15m)` },
    { name: "Underlying Movement", weight: weights.underlyingMovement, available: !!m.underlying && m.underlying.changePct !== null,
      value: lin((m.underlying?.changePct ?? 0) * dir, 0, 2), note: `underlying ${fmt(m.underlying?.changePct)}%` },
    { name: "Underlying Order Flow", weight: weights.underlyingOrderFlow, available: !!m.underlying?.flow,
      value: m.underlying?.flow ? lin(m.underlying.flow.imbalance300 * dir, 0, 0.35) : 0, note: uc.level },
    { name: "Liquidity & Spread", weight: weights.liquiditySpread, available: m.spreadPct !== null,
      value: m.hasBid ? 1 - lin(m.spreadPct, 8, 40) : 0, note: m.hasBid ? `spread ${fmt(m.spreadPct)}%` : "no bid" },
    { name: "IV Behavior", weight: weights.ivBehavior, available: m.ivChangePct !== null,
      value: m.ivChangePct === null ? 0 : m.ivChangePct < -5 ? 0.3 : m.ivChangePct > 50 ? 0.2 : m.ivChangePct <= 20 ? 1 : 0.6, note: `IV ${fmt(m.ivChangePct)}% vs 30m` },
  ];
  let score = combine(f);
  const caps: string[] = [];
  // A single big print cannot carry the score (spec: no 95 from one print).
  if (m.largeTrades15m <= 1 && m.repeatedLargeBuyRun < 2) { score = Math.min(score, 64); caps.push("Single/isolated print — capped at 64"); }
  if (!m.tradeLevel) { score = Math.min(score, 60); caps.push("Snapshot-only data — capped at 60"); }
  if (!m.benchmarkWarm) { score = Math.min(score, 70); caps.push("Contract benchmark not warm"); }
  return { score: Math.round(score), factors: f, caps };
}

export function whaleLabel(score: number): string {
  if (score >= 95) return "Exceptional Activity";
  if (score >= 85) return "High Conviction Whale";
  if (score >= 75) return "Early Whale Candidate";
  if (score >= 65) return "Strong Whale Activity";
  if (score >= 50) return "Developing Whale";
  if (score >= 30) return "Activity";
  return "No Signal";
}

// ───────────────────────── Acceleration ─────────────────────────

export type AccelerationFlag = "ACTIVITY ACCELERATION" | "PREMIUM ACCELERATION" | "PRICE ACCELERATION" | "FULL ACCELERATION";

export interface AccelerationResult extends Scored { flags: AccelerationFlag[] }

export function accelerationScore(m: ContractMetrics): AccelerationResult {
  const w1 = m.windows[60], w5 = m.windows[300];
  const ratio = (a: number, b: number) => (b > 0 ? a / b : a > 0 ? 3 : 1);
  const volChange = Math.max(ratio(w1.volume, w1.prevVolume), ratio(w5.volume, w5.prevVolume));
  const tradeChange = m.tradeLevel ? Math.max(ratio(w1.trades, w1.prevTrades), ratio(w5.trades, w5.prevTrades)) : 1;
  const premChange = Math.max(ratio(w1.premium, w1.prevPremium), ratio(w5.premium, w5.prevPremium));
  const largeFreq = w5.large - w5.prevLarge;
  const netNow = w5.buyVolume - w5.sellVolume, netPrev = w5.prevBuyVolume - w5.prevSellVolume;
  const f: ScoreFactor[] = [
    { name: "Volume Change", weight: 22, available: true, value: lin(Math.log2(volChange), 0.5, 3), note: `${fmt(volChange)}×` },
    { name: "Trade Count Change", weight: 15, available: m.tradeLevel, value: lin(Math.log2(tradeChange), 0.5, 3), note: `${fmt(tradeChange)}×` },
    { name: "Premium Flow Change", weight: 18, available: true, value: lin(Math.log2(premChange), 0.5, 3), note: `${fmt(premChange)}×` },
    { name: "Large Trade Frequency", weight: 12, available: m.tradeLevel, value: lin(largeFreq, 0, 4), note: `${largeFreq >= 0 ? "+" : ""}${largeFreq} large prints vs prior 5m` },
    { name: "Price Change", weight: 15, available: m.priceChange5mPct !== null, value: lin(m.priceChange5mPct, 2, 40), note: `${fmt(m.priceChange5mPct)}% (5m)` },
    { name: "Delta Change", weight: 10, available: m.tradeLevel, value: lin(netNow - netPrev, 0, Math.max(20, w5.volume * 0.5)), note: `net buy ${netNow - netPrev >= 0 ? "+" : ""}${Math.round(netNow - netPrev)}` },
    { name: "Quote Change", weight: 8, available: m.spreadImprovement !== null, value: lin(m.spreadImprovement, 0, 15), note: `spread ${fmt(m.spreadImprovement)} pts tighter` },
  ];
  const flags: AccelerationFlag[] = [];
  const activity = volChange >= 2 && (!m.tradeLevel || tradeChange >= 2) && w5.volume > 0;
  const premiumAcc = premChange >= 2 && m.premiumFlow.acceleration > 0;
  const priceAcc = (m.priceChange5mPct ?? 0) >= 10;
  if (activity) flags.push("ACTIVITY ACCELERATION");
  if (premiumAcc) flags.push("PREMIUM ACCELERATION");
  if (priceAcc) flags.push("PRICE ACCELERATION");
  if (activity && premiumAcc && priceAcc) flags.push("FULL ACCELERATION");
  return { score: Math.round(combine(f)), factors: f, caps: [], flags };
}

// ───────────────────────── Contract Quality ─────────────────────────

export function contractQuality(m: ContractMetrics): Scored {
  const dteVal = m.dte;
  const dteScore = dteVal < 1 ? 0 : dteVal < 3 ? 0.3 : dteVal <= 45 ? 1 : dteVal <= 90 ? 0.7 : 0.4;
  const absDelta = m.delta !== null ? Math.abs(m.delta) : null;
  const deltaScore = absDelta === null ? 0 : absDelta < 0.05 ? 0.1 : absDelta < 0.15 ? 0.5 : absDelta <= 0.55 ? 1 : 0.7;
  const f: ScoreFactor[] = [
    { name: "Liquidity", weight: 15, available: m.dayVolume !== null, value: lin(Math.log10(Math.max(1, m.dayVolume ?? 0)), 1, 3.5), note: `day volume ${m.dayVolume ?? "n/a"}` },
    { name: "Spread", weight: 20, available: m.spreadPct !== null, value: 1 - lin(m.spreadPct, 5, 40), note: `${fmt(m.spreadPct)}%` },
    { name: "Bid Availability", weight: 10, available: m.bid !== null, value: m.hasBid ? 1 : 0, note: m.hasBid ? `bid ${m.bid}` : "NO BID" },
    { name: "Volume", weight: 8, available: true, value: lin(m.windows[900].volume, 10, 500), note: `${m.windows[900].volume} in 15m` },
    { name: "Open Interest", weight: 10, available: m.openInterest !== null, value: lin(Math.log10(Math.max(1, m.openInterest ?? 0)), 1.5, 3.5), note: `OI ${m.openInterest ?? "n/a"}` },
    { name: "DTE", weight: 12, available: Number.isFinite(dteVal), value: dteScore, note: `${fmt(dteVal)} days` },
    { name: "Delta", weight: 10, available: absDelta !== null, value: deltaScore, note: `Δ ${fmt(m.delta, 2)}` },
    { name: "IV", weight: 5, available: m.iv !== null, value: m.iv === null ? 0 : 1 - lin(m.iv, 1.0, 3.0), note: `IV ${fmt(m.iv !== null ? m.iv * 100 : null, 0)}%` },
    { name: "Underlying Liquidity", weight: 5, available: !!m.underlying, value: m.underlying?.flow ? 1 : m.underlying?.price ? 0.6 : 0, note: m.underlying?.flow ? "live equity flow" : "price only" },
    { name: "Strike Distance", weight: 5, available: m.otmPct !== null, value: m.otmPct === null ? 0 : 1 - lin(m.otmPct, 5, 30), note: `${fmt(m.otmPct)}% OTM` },
  ];
  let score = combine(f);
  const caps: string[] = [];
  // Tradability gates: an untradeable contract cannot be "quality" however good the rest looks.
  if (m.bid !== null && !m.hasBid) { score = Math.min(score, 35); caps.push("No bid — capped at 35"); }
  if ((m.spreadPct ?? 0) > 40) { score = Math.min(score, 40); caps.push("Spread > 40% — capped at 40"); }
  if (m.dte < 1) { score = Math.min(score, 20); caps.push("Expiring today — capped at 20"); }
  return { score: Math.round(score), factors: f, caps };
}

// ───────────────────────── Trap detector ─────────────────────────

export type TrapLevel = "Low Trap Risk" | "Moderate Trap Risk" | "High Trap Risk" | "Extreme Trap Risk";
export interface TrapResult extends Scored { level: TrapLevel; triggers: string[] }

export function trapScore(m: ContractMetrics, right: OptionRight, uc: UnderlyingConfirmation): TrapResult {
  const triggers: string[] = [];
  let pts = 0;
  const hit = (cond: boolean, w: number, label: string) => { if (cond) { pts += w; triggers.push(label); } };
  hit(m.tradeLevel && m.largeTrades15m === 1 && m.repeatedLargeBuyRun < 2, 15, "Isolated Large Print");
  hit(m.tradeLevel && m.windows[900].trades > 0 && m.windows[900].trades < 3, 8, "No Repeated Trades");
  hit((m.spreadPct ?? 0) > 35, 12, "Wide Spread");
  hit(m.bid !== null && !m.hasBid, 12, "No Bid");
  hit((m.iv ?? 0) > 2.5, 8, "Extreme IV");
  hit((m.otmPct ?? 0) > 25, 10, "Far OTM");
  hit(m.dte < 2, 10, "Near Expiration");
  hit((m.dayVolume ?? 0) < 50 && (m.openInterest ?? 0) < 100, 8, "Poor Liquidity");
  hit(m.volumeRatio5m >= 3 && (m.priceChange15mPct ?? 0) <= 0, 8, "Volume Without Price Confirmation");
  hit((m.priceChange15mPct ?? 0) < -15, 10, "Contract Price Declining");
  hit(uc.available && uc.score < 20 && (m.underlying?.changePct ?? 0) * (right === "call" ? 1 : -1) < -0.5, 8, "Underlying Weak");
  hit(m.minutesSinceUnusual !== null && m.minutesSinceUnusual > 20 && m.windows[900].volume < m.baselineVolPerMin * 15 * 1.2, 8, "No Follow Through");
  hit((m.drawdownFromPeakPct ?? 0) < -40 && (m.priceChangeSinceUnusualPct ?? 0) < 20, 12, "Premium Spike Followed by Collapse");
  hit((m.priceChangeSinceUnusualPct ?? 0) > 150, 10, "Late Stage Activity");
  hit(m.volumeRatio5m >= 3 && (!uc.available || uc.score < 20), 8, "Whale Activity Without Underlying Confirmation");
  const ev = earningsBeforeExpiry(m);
  hit(ev.before && (m.iv ?? 0) > 0.8, 10, "Earnings Before Expiry (IV crush risk)");
  const score = Math.min(100, pts);
  const level: TrapLevel = score >= 70 ? "Extreme Trap Risk" : score >= 45 ? "High Trap Risk" : score >= 25 ? "Moderate Trap Risk" : "Low Trap Risk";
  return { score, factors: [], caps: [], level, triggers };
}

// ───────────────────────── Lottery classifier ─────────────────────────

export type LotteryClass = "QUALITY CHEAP CONTRACT" | "SPECULATIVE" | "LOTTERY" | "EXTREME LOTTERY RISK";

export function lotteryClass(m: ContractMetrics, uc: UnderlyingConfirmation): { cls: LotteryClass; factors: string[] } {
  const factors: string[] = [];
  const add = (cond: boolean, label: string) => { if (cond) factors.push(label); };
  add((m.otmPct ?? 0) > 20, "Extremely Far OTM");
  add(m.delta !== null && Math.abs(m.delta) < 0.08, "Very Low Delta");
  add((m.spreadPct ?? 0) > 40, "Extremely Wide Spread");
  add((m.dayVolume ?? 0) < 50, "Low Liquidity");
  add(m.bid !== null && !m.hasBid, "No Bid");
  add(m.dte < 3, "Near Expiration");
  add((m.iv ?? 0) > 2, "High IV");
  add(!uc.available || uc.score < 20, "No Underlying Confirmation");
  add(m.tradeLevel && m.largeTrades15m === 1 && m.repeatedLargeBuyRun < 2, "Isolated Trade");
  add(m.minutesSinceUnusual !== null && m.minutesSinceUnusual > 20 && m.windows[900].volume === 0, "No Follow Through");
  const n = factors.length;
  const severe = factors.includes("No Bid") || factors.includes("Extremely Far OTM") || factors.includes("Near Expiration");
  const cls: LotteryClass = n >= 6 || (severe && n >= 4) ? "EXTREME LOTTERY RISK" : n >= 4 ? "LOTTERY" : n >= 2 ? "SPECULATIVE" : "QUALITY CHEAP CONTRACT";
  return { cls, factors };
}

// ───────────────────────── Early Score ─────────────────────────

export function earlyScore(
  m: ContractMetrics,
  right: OptionRight,
  ctx: { passedAwakening: boolean; exhaustion: boolean; uc: UnderlyingConfirmation; accel: AccelerationResult },
  weights: EarlyWeights = DEFAULT_EARLY_WEIGHTS,
): Scored {
  assertWeightsSum100(weights, "Early Score");
  const since = m.minutesSinceUnusual;
  const priceRun = m.priceChangeSinceUnusualPct ?? m.priceChange60mPct ?? 0;
  const f: ScoreFactor[] = [
    { name: "First Unusual Activity", weight: weights.firstUnusualActivity, available: since !== null, value: since === null ? 0 : since <= 15 ? 1 : 1 - lin(since, 15, 120), note: since === null ? "no unusual activity yet" : `${fmt(since, 0)} min ago` },
    { name: "Dormant Awakening", weight: weights.dormantAwakening, available: true, value: ctx.passedAwakening ? 1 : 0, note: ctx.passedAwakening ? "woke from dormancy" : "was not dormant" },
    { name: "Large Trade", weight: weights.largeTrade, available: m.tradeLevel, value: lin(m.largeTrades15m, 0, 3), note: `${m.largeTrades15m} large prints` },
    { name: "Repeated Activity", weight: weights.repeatedActivity, available: m.tradeLevel, value: c01(lin(m.windows[900].trades, 3, 25) * 0.5 + lin(m.repeatedLargeBuyRun, 1, 3) * 0.5), note: `${m.windows[900].trades} trades / 15m` },
    { name: "Volume Acceleration", weight: weights.volumeAcceleration, available: true, value: ctx.accel.flags.includes("ACTIVITY ACCELERATION") ? 1 : lin(m.volumeRatio5m, 1.5, 6), note: `${fmt(m.volumeRatio5m)}× baseline` },
    { name: "Premium Acceleration", weight: weights.premiumAcceleration, available: true, value: ctx.accel.flags.includes("PREMIUM ACCELERATION") ? 1 : lin(m.premiumFlow.anomaly, 1.5, 6), note: `premium ${fmt(m.premiumFlow.anomaly)}× baseline` },
    { name: "Price Still Low", weight: weights.priceStillLow, available: m.premium !== null, value: priceRun <= 25 ? 1 : 1 - lin(priceRun, 25, 100), note: `${fmt(priceRun, 0)}% since first activity` },
    { name: "Underlying Confirmation", weight: weights.underlyingConfirmation, available: ctx.uc.available, value: ctx.uc.score / 100, note: ctx.uc.level },
    { name: "Spread Improvement", weight: weights.spreadImprovement, available: m.spreadImprovement !== null, value: lin(m.spreadImprovement, 0, 10), note: `${fmt(m.spreadImprovement)} pts` },
    { name: "Absence of Exhaustion", weight: weights.noExhaustion, available: true, value: ctx.exhaustion ? 0 : 1, note: ctx.exhaustion ? "exhaustion signs" : "no exhaustion" },
  ];
  let score = combine(f);
  const caps: string[] = [];
  if (priceRun >= 100) { score = Math.min(score, 35); caps.push("Contract already exploded (≥100%) — late"); }
  if ((m.ivChangePct ?? 0) > 60) { score *= 0.8; caps.push("IV inflated"); }
  if ((m.spreadImprovement ?? 0) < -10) { score *= 0.85; caps.push("Spread widened"); }
  if (since === null && m.volumeRatio5m < 2) { score = Math.min(score, 30); caps.push("No unusual activity"); }
  // Activity right after a published headline is a reaction, not early positioning.
  const cat = m.underlying?.catalyst;
  if (cat?.recent && cat.ageHours !== null && cat.ageHours <= 6) { score *= 0.85; caps.push(`Published news ${cat.ageHours.toFixed(1)}h ago — activity may be a reaction`); }
  return { score: Math.round(score), factors: f, caps };
}

// ───────────────────────── Explosion detector ─────────────────────────

export function explosionScore(m: ContractMetrics, ctx: { whale: number; early: number; accel: AccelerationResult; uc: UnderlyingConfirmation; trap: TrapResult; passedAwakening: boolean }): Scored {
  const f: ScoreFactor[] = [
    { name: "Unusual Activity", weight: 12, available: true, value: lin(m.volumeRatio5m, 2, 8), note: `${fmt(m.volumeRatio5m)}×` },
    { name: "Dormant Awakening", weight: 8, available: true, value: ctx.passedAwakening ? 1 : 0, note: "" },
    { name: "Large Trades", weight: 12, available: m.tradeLevel, value: lin(m.largeTrades15m, 0, 4), note: `${m.largeTrades15m}` },
    { name: "Repeated Buy Activity", weight: 12, available: m.tradeLevel, value: lin(m.largeBuys15m, 0, 4), note: `${m.largeBuys15m}` },
    { name: "Premium Flow Increasing", weight: 12, available: true, value: ctx.accel.flags.includes("PREMIUM ACCELERATION") ? 1 : lin(m.premiumFlow.anomaly, 1.5, 5), note: "" },
    { name: "Volume Increasing", weight: 10, available: true, value: ctx.accel.flags.includes("ACTIVITY ACCELERATION") ? 1 : 0.3 * lin(m.volumeRatio1m, 1, 4), note: "" },
    { name: "Spread Improving", weight: 6, available: m.spreadImprovement !== null, value: lin(m.spreadImprovement, 0, 10), note: "" },
    { name: "Underlying Confirmation", weight: 14, available: ctx.uc.available, value: ctx.uc.score / 100, note: ctx.uc.level },
    { name: "Price Structure Favorable", weight: 6, available: !!m.underlying, value: m.underlying?.resistance && m.underlying.price ? lin(m.underlying.price / m.underlying.resistance, 0.97, 1.0) : 0, note: "" },
    { name: "No Major Trap Factors", weight: 8, available: true, value: 1 - ctx.trap.score / 100, note: ctx.trap.level },
  ];
  let score = combine(f);
  const caps: string[] = [];
  if (ctx.trap.score >= 70) { score = Math.min(score, 40); caps.push("Extreme trap risk"); }
  return { score: Math.round(score), factors: f, caps };
}

export function explosionLabel(score: number): string {
  if (score >= 90) return "Extreme Activity";
  if (score >= 80) return "High Acceleration Setup";
  if (score >= 70) return "Strong Potential";
  if (score >= 55) return "Potential";
  if (score >= 40) return "Monitor";
  return "Weak";
}

// ───────────────────────── Risk Engine ─────────────────────────

export type RiskLevel = "LOW" | "MODERATE" | "HIGH" | "EXTREME";

export function riskLevel(m: ContractMetrics, quality: number, trap: TrapResult, dataConfidence: number): { level: RiskLevel; reasons: string[] } {
  const reasons: string[] = [];
  let pts = 0;
  if ((m.spreadPct ?? 100) > 25) { pts += 2; reasons.push("Wide bid/ask spread"); }
  if (m.dte < 5) { pts += 2; reasons.push("Short DTE — fast time decay"); }
  if (m.theta !== null && m.premium && Math.abs(m.theta) / m.premium > 0.1) { pts += 1; reasons.push("Theta >10% of premium per day"); }
  if ((m.iv ?? 0) > 1.5) { pts += 1; reasons.push("High IV"); }
  if (m.delta !== null && Math.abs(m.delta) < 0.1) { pts += 1; reasons.push("Very low delta"); }
  if ((m.otmPct ?? 0) > 15) { pts += 1; reasons.push("Far from the money"); }
  if (quality < 40) { pts += 2; reasons.push("Low contract quality"); }
  if (trap.score >= 45) { pts += 2; reasons.push(trap.level); }
  if (dataConfidence < 50) { pts += 2; reasons.push("Low data confidence"); }
  const ev = earningsBeforeExpiry(m);
  if (ev.before) { pts += 2; reasons.push(`Earnings in ${ev.daysUntil !== null ? Math.max(0, ev.daysUntil).toFixed(1) : "?"} days — before expiry (IV crush)`); }
  const level: RiskLevel = pts >= 8 ? "EXTREME" : pts >= 5 ? "HIGH" : pts >= 2 ? "MODERATE" : "LOW";
  return { level, reasons };
}

// ───────────────────────── Explanations ─────────────────────────

export function explain(scored: Scored[], extraNegatives: string[] = []): { positives: string[]; negatives: string[] } {
  const positives: string[] = [];
  const negatives: string[] = [];
  const seen = new Set<string>();
  for (const s of scored) {
    for (const f of s.factors) {
      const key = f.name;
      if (seen.has(key)) continue;
      if (!f.available) { negatives.push(`${f.name}: unavailable (${f.note})`); seen.add(key); continue; }
      if (f.value >= 0.6 && f.weight >= 5) { positives.push(`${f.name}: ${f.note}`); seen.add(key); }
      else if (f.value <= 0.15 && f.weight >= 8) { negatives.push(`${f.name}: ${f.note}`); seen.add(key); }
    }
    negatives.push(...s.caps);
  }
  negatives.push(...extraNegatives);
  return { positives: positives.slice(0, 10), negatives: [...new Set(negatives)].slice(0, 10) };
}
