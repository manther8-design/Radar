// ============================================================
// TREND ODDS — clear P(up) / P(down) / P(chop) with anti-flip
// Combines engine votes + range chop; hysteresis stops whipsaw.
// ============================================================

import type { FootprintCandle } from "@/lib/types/market";
import type { CrashCatchState } from "@/lib/engine/crashCatch";
import type { PreWaveState } from "@/lib/engine/preWave";
import type { WaveVisionState } from "@/lib/engine/waveVision";
import type { ForceFlowState } from "@/lib/engine/forceFlow";
import type { SmartMoneyState } from "@/lib/engine/smartMoney";
import type { PivotLevelsState } from "@/lib/engine/pivotLevels";
import type { TradeSignalState } from "@/lib/engine/alerts";
import type { ArbiterDecision } from "@/lib/engine/waveArbiter";
import type { HtfBiasState } from "@/lib/engine/htfBias";
import type { VolSessionState } from "@/lib/engine/volSessionFilter";

export type TrendLean = "up" | "down" | "chop";

export interface TrendOddsState {
  /** 0–100 probability mass for upside. */
  upProb: number;
  /** 0–100 probability mass for downside. */
  downProb: number;
  /** 0–100 chop / noise / conflict mass. */
  chopProb: number;
  lean: TrendLean;
  leanLabel: string;
  /** How trustworthy the lean is (after hysteresis). */
  confidence: number;
  /** True when previous lean was held despite a mild opposite tick. */
  sticky: boolean;
  votesUp: number;
  votesDown: number;
  /** Net edge: upProb − downProb (negative = bearish). */
  edge: number;
  summary: string;
  factors: string[];
}

export const IDLE_TREND_ODDS: TrendOddsState = {
  upProb: 33,
  downProb: 33,
  chopProb: 34,
  lean: "chop",
  leanLabel: "تذبذب — لا ميل واضح",
  confidence: 0,
  sticky: false,
  votesUp: 0,
  votesDown: 0,
  edge: 0,
  summary: "بانتظار اتفاق المحركات",
  factors: [],
};

const ENTER_GAP = 16;
const FLIP_GAP = 22;
const HOLD_GAP = 8;
const MAX_CHOP_FOR_LEAN = 42;

type Vote = { side: "up" | "down"; weight: number; label: string };

function clamp(n: number, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, n));
}

function roundProb(n: number) {
  return Math.round(clamp(n));
}

/** Count direction flips in recent closes (whipsaw). */
export function countWhipsaw(candles: FootprintCandle[], lookback = 12): number {
  const slice = candles.filter((c) => c.complete !== false).slice(-lookback);
  if (slice.length < 4) return 0;
  let flips = 0;
  let prev = 0;
  for (let i = 1; i < slice.length; i++) {
    const d = Math.sign(slice[i]!.close - slice[i - 1]!.close);
    if (d === 0) continue;
    if (prev !== 0 && d !== prev) flips++;
    prev = d;
  }
  return flips;
}

/** ATR% of price over last N bars — elevated = noisy tape. */
export function atrPct(candles: FootprintCandle[], lookback = 14): number {
  const slice = candles.filter((c) => c.complete !== false).slice(-lookback);
  if (slice.length < 3) return 0;
  let sum = 0;
  for (let i = 1; i < slice.length; i++) {
    const c = slice[i]!;
    const p = slice[i - 1]!;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    sum += tr;
  }
  const atr = sum / (slice.length - 1);
  const px = slice[slice.length - 1]!.close;
  return px > 0 ? (atr / px) * 100 : 0;
}

function collectVotes(input: {
  smart?: SmartMoneyState | null;
  pivot?: PivotLevelsState | null;
  vision?: WaveVisionState | null;
  crash?: CrashCatchState | null;
  preWave?: PreWaveState | null;
  force?: ForceFlowState | null;
  scalp?: TradeSignalState | null;
  swing?: TradeSignalState | null;
  arbiter?: ArbiterDecision | null;
  htf?: HtfBiasState | null;
  /** Soft multipliers from outcome tracker (source → 0.5–1.5). */
  engineWeights?: Record<string, number> | null;
}): Vote[] {
  const ew = input.engineWeights ?? {};
  const mul = (source: string) => ew[source] ?? 1;
  const votes: Vote[] = [];
  const push = (side: "buy" | "sell" | "wait" | "none" | "bullish" | "bearish" | "range", weight: number, label: string) => {
    if (side === "buy" || side === "bullish") votes.push({ side: "up", weight, label });
    else if (side === "sell" || side === "bearish") votes.push({ side: "down", weight, label });
  };

  const sm = input.smart;
  if (sm && sm.side !== "none") {
    const w = (sm.armed ? 1.35 : 0.85) * (sm.readiness / 100) * 28 * mul("smartMoney");
    push(sm.side, w, `SM ${sm.readiness}%`);
  }

  const piv = input.pivot;
  if (piv && piv.bias !== "wait") {
    const w = (piv.biasScore / 100) * 22 * (1 + Math.min(piv.dwellBars, 10) * 0.04);
    push(piv.bias, w, `PP ${piv.biasScore}%`);
  }

  const vis = input.vision;
  if (vis && vis.bias !== "range") {
    const w = (vis.biasScore / 100) * 18 * mul("waveVision");
    push(vis.bias, w, `Vision ${vis.biasScore}%`);
  }

  const crash = input.crash;
  if (crash && crash.side !== "none") {
    const w = (crash.armed ? 1.4 : 0.7) * (crash.risk / 100) * 24 * mul("crashCatch");
    push(crash.side, w, `Crash ${crash.risk}%`);
  }

  const pre = input.preWave;
  if (pre && pre.side !== "none") {
    const w = (pre.armed ? 1.25 : 0.75) * (pre.readiness / 100) * 20 * mul("preWave");
    push(pre.side, w, `Pre ${pre.readiness}%`);
  }

  const force = input.force;
  if (force && force.side !== "none") {
    const w = (force.armed ? 1.3 : 0.7) * (force.score / 100) * 18 * mul("forceFlow");
    push(force.side, w, `Force ${force.score}%`);
  }

  const swing = input.swing;
  if (swing && swing.bias !== "wait") {
    push(swing.bias, Math.min(16, 4 + swing.score * 3) * mul("swing"), `Swing ${swing.score}`);
  }

  const scalp = input.scalp;
  if (scalp && scalp.bias !== "wait") {
    // Scalp is noisy — low weight
    push(scalp.bias, Math.min(8, 2 + scalp.score * 1.5) * mul("scalp"), `Scalp ${scalp.score}`);
  }

  const arb = input.arbiter;
  if (arb && arb.bias !== "wait" && !arb.conflict) {
    push(arb.bias, (arb.confidence / 100) * 12 * mul(arb.source), `Arb ${arb.confidence}%`);
  } else if (arb?.conflict) {
    // Conflict adds no directional vote — chop handled separately
  }

  const htf = input.htf;
  if (htf && htf.confirm !== "wait") {
    const w = (htf.aligned ? 1.25 : 0.9) * 16;
    push(htf.confirm, w, `HTF ${htf.confirm}`);
  }

  return votes;
}

function leanLabelOf(lean: TrendLean, up: number, down: number, conf: number, sticky: boolean): string {
  if (lean === "chop") return "تذبذب عالي — انتظر وضوح";
  const side = lean === "up" ? "صعود" : "هبوط";
  const pct = lean === "up" ? up : down;
  if (conf >= 72 && pct >= 60) return `احتمال ${side} قوي ${pct}%`;
  if (sticky) return `احتمال ${side} ${pct}% (ثابت)`;
  if (conf >= 55) return `احتمال ${side} ${pct}%`;
  return `ميل خفيف لـ${side} ${pct}%`;
}

function writeSummary(state: Omit<TrendOddsState, "summary" | "leanLabel">): string {
  if (state.lean === "chop") {
    return `السوق متذبذب (تذبذب ${state.chopProb}%) — لا تعتمد إشارة شراء/بيع حتى يتضح الميل`;
  }
  const side = state.lean === "up" ? "الصعود" : "الهبوط";
  const pct = state.lean === "up" ? state.upProb : state.downProb;
  const opp = state.lean === "up" ? state.downProb : state.upProb;
  const hold = state.sticky ? " · مثبت ضد الانعكاس السريع" : "";
  return `احتمال ${side} ${pct}% مقابل ${opp}% · ثقة ${state.confidence}%${hold}`;
}

/**
 * Raw odds from engine votes + tape chop. Does not apply hysteresis.
 */
export function calcTrendOddsRaw(input: {
  candles?: FootprintCandle[];
  smart?: SmartMoneyState | null;
  pivot?: PivotLevelsState | null;
  vision?: WaveVisionState | null;
  crash?: CrashCatchState | null;
  preWave?: PreWaveState | null;
  force?: ForceFlowState | null;
  scalp?: TradeSignalState | null;
  swing?: TradeSignalState | null;
  arbiter?: ArbiterDecision | null;
  htf?: HtfBiasState | null;
  engineWeights?: Record<string, number> | null;
  vol?: VolSessionState | null;
}): Omit<TrendOddsState, "sticky"> & { sticky?: boolean } {
  const votes = collectVotes(input);
  let votesUp = 0;
  let votesDown = 0;
  const factors: string[] = [];
  for (const v of votes) {
    if (v.side === "up") votesUp += v.weight;
    else votesDown += v.weight;
    factors.push(`${v.label}→${v.side === "up" ? "صعود" : "هبوط"}`);
  }

  const candles = input.candles ?? [];
  const flips = countWhipsaw(candles);
  const atr = atrPct(candles);
  const conflict =
    (input.arbiter?.conflict ? 18 : 0) +
    (input.scalp &&
    input.swing &&
    input.scalp.bias !== "wait" &&
    input.swing.bias !== "wait" &&
    input.scalp.bias !== input.swing.bias
      ? 14
      : 0);

  // Near PP with low progress = balance / chop
  const piv = input.pivot;
  const nearPp =
    piv && piv.bias !== "wait" && piv.progressK < 0.2 && piv.dwellBars < 3
      ? 12
      : piv?.lean === "neutral"
        ? 16
        : 0;

  const visionRange = input.vision?.bias === "range" ? 10 + Math.max(0, 40 - input.vision.biasScore) * 0.25 : 0;
  const whipChop = Math.min(28, flips * 3.5);
  const atrChop = atr >= 1.2 ? Math.min(22, (atr - 1.2) * 10) : atr >= 0.7 ? (atr - 0.7) * 12 : 0;
  const volChop = input.vol?.block ? (input.vol.elevated ? 18 : 12) : 0;
  const htfChop = input.htf?.confirm === "wait" ? 10 : 0;

  let chopMass = 12 + whipChop + atrChop + conflict + nearPp + visionRange + volChop + htfChop;
  // When engines disagree strongly, inflate chop
  if (votesUp > 8 && votesDown > 8) {
    const ratio = Math.min(votesUp, votesDown) / Math.max(votesUp, votesDown);
    chopMass += ratio * 22;
  }
  if (votesUp + votesDown < 12) chopMass += 18; // thin evidence

  chopMass = clamp(chopMass, 8, 70);

  const dirMass = Math.max(0, 100 - chopMass);
  const totalVotes = votesUp + votesDown;
  let upShare = 0.5;
  let downShare = 0.5;
  if (totalVotes > 0.01) {
    upShare = votesUp / totalVotes;
    downShare = votesDown / totalVotes;
  }

  let upProb = roundProb(dirMass * upShare);
  let downProb = roundProb(dirMass * downShare);
  let chopProb = roundProb(100 - upProb - downProb);
  // Fix rounding drift
  const sum = upProb + downProb + chopProb;
  if (sum !== 100) chopProb = clamp(chopProb + (100 - sum));

  const edge = upProb - downProb;
  let lean: TrendLean = "chop";
  if (chopProb <= MAX_CHOP_FOR_LEAN && Math.abs(edge) >= ENTER_GAP) {
    lean = edge > 0 ? "up" : "down";
  }

  const confidence =
    lean === "chop"
      ? roundProb(Math.max(0, 40 - chopProb * 0.4))
      : roundProb(Math.min(95, Math.abs(edge) * 1.1 + (lean === "up" ? upProb : downProb) * 0.35 - chopProb * 0.25));

  const base = {
    upProb,
    downProb,
    chopProb,
    lean,
    leanLabel: leanLabelOf(lean, upProb, downProb, confidence, false),
    confidence,
    sticky: false,
    votesUp: Math.round(votesUp * 10) / 10,
    votesDown: Math.round(votesDown * 10) / 10,
    edge,
    factors: factors.slice(0, 8),
  };
  return { ...base, summary: writeSummary(base) };
}

/**
 * Apply hysteresis so mild opposite ticks do not flip the lean.
 */
export function stabilizeTrendOdds(
  raw: ReturnType<typeof calcTrendOddsRaw>,
  prev: TrendOddsState | null | undefined,
): TrendOddsState {
  if (!prev || prev.lean === "chop") {
    const lean = raw.lean;
    const confidence = raw.confidence;
    const out: TrendOddsState = {
      ...raw,
      lean,
      sticky: false,
      confidence,
      leanLabel: leanLabelOf(lean, raw.upProb, raw.downProb, confidence, false),
      summary: "",
    };
    out.summary = writeSummary(out);
    return out;
  }

  const prevLean = prev.lean;
  const edge = raw.upProb - raw.downProb;
  const favorPrev = prevLean === "up" ? edge : -edge;
  const favorOpp = -favorPrev;

  let lean: TrendLean = prevLean;
  let sticky = false;

  if (raw.chopProb > MAX_CHOP_FOR_LEAN + 8) {
    // Only drop to chop if previous edge is gone
    if (favorPrev < HOLD_GAP) lean = "chop";
    else {
      lean = prevLean;
      sticky = true;
    }
  } else if (favorOpp >= FLIP_GAP && raw.chopProb <= MAX_CHOP_FOR_LEAN) {
    lean = prevLean === "up" ? "down" : "up";
    sticky = false;
  } else if (favorPrev >= HOLD_GAP || raw.chopProb <= MAX_CHOP_FOR_LEAN) {
    lean = prevLean;
    sticky = raw.lean !== prevLean && raw.lean !== "chop";
  } else {
    lean = "chop";
  }

  const confidence =
    lean === "chop"
      ? roundProb(Math.max(0, 35 - raw.chopProb * 0.35))
      : roundProb(
          Math.min(
            96,
            (lean === "up" ? raw.upProb : raw.downProb) * 0.45 +
              Math.abs(edge) * 0.9 +
              (sticky ? 6 : 0) -
              raw.chopProb * 0.2,
          ),
        );

  const out: TrendOddsState = {
    ...raw,
    lean,
    sticky,
    confidence,
    leanLabel: leanLabelOf(lean, raw.upProb, raw.downProb, confidence, sticky),
    summary: "",
  };
  out.summary = writeSummary(out);
  return out;
}

/** Full pipeline: raw votes → stabilize. */
export function calcTrendOdds(
  input: Parameters<typeof calcTrendOddsRaw>[0] & { prev?: TrendOddsState | null },
): TrendOddsState {
  const raw = calcTrendOddsRaw(input);
  return stabilizeTrendOdds(raw, input.prev);
}
