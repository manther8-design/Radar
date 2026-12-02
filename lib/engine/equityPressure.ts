/**
 * Phase 4.4 / 4.5 — Absorption, Accumulation and Distribution for equities.
 *
 * Every state requires several independent factors; no single indicator can
 * trigger POTENTIAL or CONFIRMED. Factors that cannot be measured (e.g. bid
 * support without quotes) are reported as unavailable and score zero.
 */
import type { FlowWindowStats } from "@/lib/marketdata/multiWindowFlow";
import type { LargeClusterState } from "@/lib/marketdata/largeTrades";

export type PressureState = "NONE" | "POTENTIAL" | "CONFIRMED";

export interface PressureFactor {
  name: string;
  value: number; // 0..1
  available: boolean;
  detail: string;
}

export interface AbsorptionResult {
  side: "buy" | "sell" | "none";
  score: number; // 0..100
  durationEvals: number;
  tests: number;
  reasons: string[];
}

export interface PressureResult {
  accumulation: { state: PressureState; score: number; factors: PressureFactor[]; activeFactors: number };
  distribution: { state: PressureState; score: number; factors: PressureFactor[]; activeFactors: number };
  buyAbsorption: AbsorptionResult;
  sellAbsorption: AbsorptionResult;
  baselineMovePct: number;
  warm: boolean;
}

export interface PressureInput {
  timestamp: number;
  w15: FlowWindowStats;
  w60: FlowWindowStats;
  w180: FlowWindowStats;
  /** Current per-second volume vs rolling baseline (0 = no baseline yet). */
  volumeMultiple: number;
  cluster: LargeClusterState;
  /** Latest usable quote sizes (undefined = no quotes). */
  bidSize?: number;
  askSize?: number;
}

export interface PressureOptions {
  /** Minimum spacing between evaluations that count toward persistence. */
  evalIntervalMs: number;
  /** Consecutive POTENTIAL evaluations needed for CONFIRMED. */
  confirmEvals: number;
  /** Minimum active factors for POTENTIAL. */
  minFactors: number;
  /** Minimum weighted score for POTENTIAL. */
  minScore: number;
  /** Minimum prints in the 60s window before evaluating. */
  minTrades: number;
}

const DEFAULTS: PressureOptions = { evalIntervalMs: 5_000, confirmEvals: 3, minFactors: 5, minScore: 55, minTrades: 20 };
const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

interface SideTrack { potentialRun: number; state: PressureState; absorbRun: number; absorbTests: number; deltaSigns: number[] }

export class EquityPressureTracker {
  private readonly cfg: PressureOptions;
  private lastEval = 0;
  private moves: number[] = [];
  private ranges: number[] = [];
  private prevHigh180 = 0;
  private acc: SideTrack = { potentialRun: 0, state: "NONE", absorbRun: 0, absorbTests: 0, deltaSigns: [] };
  private dist: SideTrack = { potentialRun: 0, state: "NONE", absorbRun: 0, absorbTests: 0, deltaSigns: [] };
  private last: PressureResult | null = null;

  constructor(options: Partial<PressureOptions> = {}) {
    this.cfg = { ...DEFAULTS, ...options };
  }

  reset(): void {
    this.lastEval = 0;
    this.moves = [];
    this.ranges = [];
    this.prevHigh180 = 0;
    this.acc = { potentialRun: 0, state: "NONE", absorbRun: 0, absorbTests: 0, deltaSigns: [] };
    this.dist = { potentialRun: 0, state: "NONE", absorbRun: 0, absorbTests: 0, deltaSigns: [] };
    this.last = null;
  }

  evaluate(input: PressureInput): PressureResult {
    const counts = input.timestamp - this.lastEval >= this.cfg.evalIntervalMs;
    if (!counts && this.last) return this.last;
    this.lastEval = input.timestamp;
    const { w15, w60, w180 } = input;
    const enough = w60.trades >= this.cfg.minTrades;

    // Baselines are recorded from history BEFORE this evaluation is scored.
    const baselineMovePct = Math.max(0.02, median(this.moves));
    const baselineRangePct = Math.max(0.03, median(this.ranges));
    const warm = this.moves.length >= 6;

    const sign = w60.delta > 0 ? 1 : w60.delta < 0 ? -1 : 0;
    this.acc.deltaSigns.push(sign > 0 ? 1 : 0);
    this.dist.deltaSigns.push(sign < 0 ? 1 : 0);
    if (this.acc.deltaSigns.length > 12) this.acc.deltaSigns.shift();
    if (this.dist.deltaSigns.length > 12) this.dist.deltaSigns.shift();

    const buyAbs = this.absorption("buy", input, baselineMovePct, enough);
    const sellAbs = this.absorption("sell", input, baselineMovePct, enough);

    const hasQuotes = input.bidSize !== undefined && input.askSize !== undefined && (input.bidSize + input.askSize) > 0;
    const bookRatio = hasQuotes ? (input.bidSize! + 1) / (input.askSize! + 1) : 1;
    const volExp = clamp01((input.volumeMultiple - 1) / 1.5);
    const persistence = (xs: number[]) => (xs.length >= 3 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const failedBreakout = this.prevHigh180 > 0 && w60.high > this.prevHigh180 && w60.close < this.prevHigh180;
    const wickRejection = w60.high > w60.low ? (w60.high - Math.max(w60.open, w60.close)) / (w60.high - w60.low) : 0;

    const accFactors: PressureFactor[] = [
      { name: "Buy Volume Increasing", value: clamp01(w60.prevBuyVolume > 0 ? (w60.buyVolume / w60.prevBuyVolume - 1) / 0.5 : w60.buyVolume > 0 && warm ? 0.5 : 0), available: true, detail: `buy ${Math.round(w60.buyVolume)} vs prev ${Math.round(w60.prevBuyVolume)}` },
      { name: "Positive Delta", value: clamp01(w180.imbalance / 0.25), available: true, detail: `3m imbalance ${(w180.imbalance * 100).toFixed(0)}%` },
      { name: "Delta Persistence", value: clamp01((persistence(this.acc.deltaSigns) - 0.5) / 0.35), available: this.acc.deltaSigns.length >= 3, detail: `${Math.round(persistence(this.acc.deltaSigns) * 100)}% of evals positive` },
      { name: "Repeated Buy Trades", value: clamp01(w60.sellTrades > 0 ? (w60.buyTrades / w60.sellTrades - 1) / 0.6 : w60.buyTrades >= 5 ? 1 : 0), available: true, detail: `${w60.buyTrades} buys / ${w60.sellTrades} sells` },
      { name: "Large Buy Trades", value: clamp01((input.cluster.buyCount - input.cluster.sellCount) / 3), available: true, detail: `${input.cluster.buyCount} large buys` },
      { name: "Price Stability", value: warm ? clamp01(1 - Math.abs(w180.priceChangePct) / (baselineMovePct * 3)) : 0, available: warm, detail: `3m move ${w180.priceChangePct.toFixed(2)}%` },
      { name: "Volume Expansion", value: volExp, available: input.volumeMultiple > 0, detail: `${input.volumeMultiple.toFixed(2)}× baseline` },
      { name: "Bid Support", value: hasQuotes ? clamp01((bookRatio - 1) / 1) : 0, available: hasQuotes, detail: hasQuotes ? `bid/ask size ${bookRatio.toFixed(2)}` : "no quotes" },
      { name: "Liquidity Absorption", value: buyAbs.score / 100, available: true, detail: `buy absorption ${buyAbs.score}` },
      { name: "Price Compression", value: warm ? clamp01(1 - w180.rangePct / (baselineRangePct * 3)) : 0, available: warm, detail: `3m range ${w180.rangePct.toFixed(2)}%` },
    ];
    const distFactors: PressureFactor[] = [
      { name: "Sell Volume Increasing", value: clamp01(w60.prevSellVolume > 0 ? (w60.sellVolume / w60.prevSellVolume - 1) / 0.5 : w60.sellVolume > 0 && warm ? 0.5 : 0), available: true, detail: `sell ${Math.round(w60.sellVolume)} vs prev ${Math.round(w60.prevSellVolume)}` },
      { name: "Negative Delta", value: clamp01(-w180.imbalance / 0.25), available: true, detail: `3m imbalance ${(w180.imbalance * 100).toFixed(0)}%` },
      { name: "Repeated Sell Trades", value: clamp01(w60.buyTrades > 0 ? (w60.sellTrades / w60.buyTrades - 1) / 0.6 : w60.sellTrades >= 5 ? 1 : 0), available: true, detail: `${w60.sellTrades} sells / ${w60.buyTrades} buys` },
      { name: "Large Sell Trades", value: clamp01((input.cluster.sellCount - input.cluster.buyCount) / 3), available: true, detail: `${input.cluster.sellCount} large sells` },
      { name: "Weak Bid Support", value: hasQuotes ? clamp01((1 / bookRatio - 1) / 1) : 0, available: hasQuotes, detail: hasQuotes ? `bid/ask size ${bookRatio.toFixed(2)}` : "no quotes" },
      { name: "Price Failure", value: warm && w180.high > w180.low ? clamp01(((w180.high - w180.close) / (w180.high - w180.low) - 0.4) / 0.4) : 0, available: warm, detail: "close vs 3m high" },
      { name: "Volume Expansion", value: volExp, available: input.volumeMultiple > 0, detail: `${input.volumeMultiple.toFixed(2)}× baseline` },
      { name: "Failed Breakout", value: failedBreakout ? 1 : 0, available: this.prevHigh180 > 0, detail: failedBreakout ? "broke prior high, closed back below" : "—" },
      { name: "Price Rejection", value: clamp01((wickRejection - 0.3) / 0.4), available: w60.high > w60.low, detail: `upper wick ${(wickRejection * 100).toFixed(0)}% of range` },
    ];

    const accumulation = this.stateFor(this.acc, accFactors, enough, ["Positive Delta", "Volume Expansion"]);
    const distribution = this.stateFor(this.dist, distFactors, enough, ["Negative Delta", "Volume Expansion"]);

    // Record baselines AFTER scoring (no look-ahead into the current evaluation).
    if (w60.trades > 0 && w60.open > 0) {
      this.moves.push(Math.abs(w60.priceChangePct));
      this.ranges.push(w180.rangePct);
      if (this.moves.length > 60) this.moves.shift();
      if (this.ranges.length > 60) this.ranges.shift();
    }
    if (w180.high > 0) this.prevHigh180 = Math.max(this.prevHigh180 * 0.999, w180.high);

    this.last = { accumulation, distribution, buyAbsorption: buyAbs, sellAbsorption: sellAbs, baselineMovePct, warm };
    return this.last;
  }

  private stateFor(track: SideTrack, factors: PressureFactor[], enough: boolean, required: string[]) {
    const weights = 1 / factors.length;
    const score = Math.round(factors.reduce((s, f) => s + f.value * weights, 0) * 100);
    const activeFactors = factors.filter((f) => f.available && f.value >= 0.5).length;
    const requiredOk = required.every((name) => (factors.find((f) => f.name === name)?.value ?? 0) >= 0.5);
    const potential = enough && requiredOk && activeFactors >= this.cfg.minFactors && score >= this.cfg.minScore;
    if (potential) track.potentialRun++;
    else track.potentialRun = Math.max(0, track.potentialRun - 2);
    const persistent = track.deltaSigns.length >= 3 && track.deltaSigns.slice(-this.cfg.confirmEvals).every((x) => x === 1);
    let state: PressureState = "NONE";
    if (potential && track.potentialRun >= this.cfg.confirmEvals && persistent) state = "CONFIRMED";
    else if (potential) state = "POTENTIAL";
    else if (track.state === "CONFIRMED" && track.potentialRun > 0) state = "POTENTIAL"; // decays one step at a time
    track.state = state;
    return { state, score, factors, activeFactors };
  }

  private absorption(side: "buy" | "sell", input: PressureInput, baselineMovePct: number, enough: boolean): AbsorptionResult {
    const { w15, w60, w180 } = input;
    const track = side === "buy" ? this.acc : this.dist;
    // Buy absorption = sell pressure that fails to push price down (and vice versa).
    const pressure = side === "buy" ? -w60.imbalance : w60.imbalance;
    const adverse = side === "buy" ? Math.max(0, -w60.priceChangePct) : Math.max(0, w60.priceChangePct);
    const expected = baselineMovePct * Math.max(1, pressure / 0.25);
    const hold = clamp01(1 - adverse / expected);
    const extreme = side === "buy" ? w180.low : w180.high;
    const nearExtreme = extreme > 0 && Math.abs((side === "buy" ? w15.low : w15.high) / extreme - 1) * 100 <= baselineMovePct * 0.5;
    const active = enough && pressure >= 0.2 && input.volumeMultiple >= 1.2 && hold >= 0.5;
    if (active) {
      track.absorbRun++;
      if (nearExtreme) track.absorbTests++;
    } else {
      track.absorbRun = 0;
      track.absorbTests = 0;
    }
    const deltaImproving = side === "buy" ? w15.delta > w15.prevDelta : w15.delta < w15.prevDelta;
    const reasons: string[] = [];
    if (!active) return { side: "none", score: 0, durationEvals: 0, tests: 0, reasons };
    const flow = clamp01(pressure / 0.5) * 0.6 + clamp01((input.volumeMultiple - 1) / 2) * 0.4;
    const score = Math.round(100 * (
      0.25 * flow +
      0.2 * hold +
      0.15 * clamp01(track.absorbRun / 6) +
      0.15 * clamp01(track.absorbTests / 3) +
      0.1 * clamp01(w60.totalVolume > 0 && w60.prevVolume > 0 ? w60.totalVolume / w60.prevVolume - 1 : 0) +
      0.1 * (deltaImproving ? 1 : 0) +
      0.05 * clamp01((track.absorbRun - 1) / 4)
    ));
    reasons.push(`${side === "buy" ? "Sell" : "Buy"} imbalance ${(pressure * 100).toFixed(0)}% with price hold ${(hold * 100).toFixed(0)}%`);
    if (track.absorbTests) reasons.push(`${track.absorbTests} tests of the ${side === "buy" ? "low" : "high"}`);
    if (deltaImproving) reasons.push("Short-term delta improving");
    return { side, score, durationEvals: track.absorbRun, tests: track.absorbTests, reasons };
  }
}
