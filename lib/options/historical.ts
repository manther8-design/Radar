/**
 * Phase 5.2 / 5.4 — Historical Pattern Engine, Backtesting and Adaptive
 * Calibration over Contract Memory records.
 *
 * Look-ahead protection: a signal is decided from score points with t ≤ the
 * decision time only; outcomes are measured from points strictly after it.
 * Win rates are withheld until the sample is large enough.
 */
import type { MemoryRecord, ScorePoint } from "./contractMemory";
import { assertWeightsSum100 } from "./scoring";

export const MIN_SAMPLE_FOR_RATES = 30;

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export interface OutcomeSummary {
  sampleSize: number;
  dataPeriod: { from: number | null; to: number | null };
  conditions: string;
  averageMfePct: number;
  averageMaePct: number;
  medianReturnPct: number;
  /** null until sampleSize ≥ MIN_SAMPLE_FOR_RATES */
  hitRatePct: number | null;
  falseSignalRatePct: number | null;
  medianTimeToPeakMin: number;
  note: string;
}

export function summarizeOutcomes(records: MemoryRecord[], conditions = "all", winThresholdPct = 100, falseIfMaeBelowPct = -50): OutcomeSummary {
  const done = records.filter((r) => r.scoreHistory.length > 0);
  const n = done.length;
  const returns = done.map((r) => (r.performance.lastPrice / r.initial.premium - 1) * 100);
  const enough = n >= MIN_SAMPLE_FOR_RATES;
  const wins = done.filter((r) => r.performance.mfePct >= winThresholdPct).length;
  const falses = done.filter((r) => r.performance.mfePct < 20 && r.performance.maePct <= falseIfMaeBelowPct).length;
  return {
    sampleSize: n,
    dataPeriod: { from: n ? Math.min(...done.map((r) => r.firstDiscoveryAt)) : null, to: n ? Math.max(...done.map((r) => r.performance.lastAt)) : null },
    conditions,
    averageMfePct: mean(done.map((r) => r.performance.mfePct)),
    averageMaePct: mean(done.map((r) => r.performance.maePct)),
    medianReturnPct: median(returns),
    hitRatePct: enough ? (wins / n) * 100 : null,
    falseSignalRatePct: enough ? (falses / n) * 100 : null,
    medianTimeToPeakMin: median(done.map((r) => r.performance.timeToPeakMs / 60_000)),
    note: enough ? "Descriptive statistics on recorded signals — not a forecast." : `Sample ${n} < ${MIN_SAMPLE_FOR_RATES}: hit/false-signal rates withheld.`,
  };
}

/** What preceded moves of at least X%? Average initial conditions per outcome bucket. */
export function precursorAnalysis(records: MemoryRecord[]) {
  const buckets = [
    { label: "≥500%", test: (r: MemoryRecord) => r.performance.mfePct >= 500 },
    { label: "≥200%", test: (r: MemoryRecord) => r.performance.mfePct >= 200 },
    { label: "≥100%", test: (r: MemoryRecord) => r.performance.mfePct >= 100 },
    { label: "Collapse (MAE ≤ -60%, MFE < 20%)", test: (r: MemoryRecord) => r.performance.maePct <= -60 && r.performance.mfePct < 20 },
  ];
  return buckets.map((b) => {
    const xs = records.filter(b.test);
    const avg = (f: (r: MemoryRecord) => number | null) => {
      const v = xs.map(f).filter((x): x is number => x !== null && Number.isFinite(x));
      return v.length ? mean(v) : null;
    };
    return {
      bucket: b.label, sampleSize: xs.length,
      avgEarly: avg((r) => r.initial.early), avgWhale: avg((r) => r.initial.whale), avgVolumeRatio: avg((r) => r.initial.volumeRatio5m),
      avgLargeTrades: avg((r) => r.initial.largeTrades15m), avgDte: avg((r) => r.initial.dte), avgDelta: avg((r) => (r.initial.delta === null ? null : Math.abs(r.initial.delta))),
      avgIv: avg((r) => r.initial.iv), avgSpreadPct: avg((r) => r.initial.spreadPct), avgOtmPct: avg((r) => r.initial.otmPct),
      lowSample: xs.length < MIN_SAMPLE_FOR_RATES,
    };
  });
}

// ─────────────────────────── Backtesting ───────────────────────────

export type SignalRule = (point: Readonly<ScorePoint>, history: ReadonlyArray<Readonly<ScorePoint>>) => boolean;

export interface BacktestOptions {
  horizonMs: number;
  winThresholdPct: number;
  /** Signal is "late" if the contract had already gained this much since discovery. */
  lateIfAlreadyUpPct: number;
}

export interface BacktestTrade { contractId: string; signalAt: number; entry: number; exit: number; mfePct: number; maePct: number; returnPct: number; timeToPeakMs: number; late: boolean }

export interface BacktestResult {
  totalSignals: number;
  winningSignals: number;
  losingSignals: number;
  hitRatePct: number | null;
  medianReturnPct: number;
  averageReturnPct: number;
  maximumGainPct: number;
  maximumLossPct: number;
  avgMfePct: number;
  avgMaePct: number;
  maxDrawdownPct: number;
  averageTimeToPeakMin: number;
  falseSignals: number;
  lateSignals: number;
  trades: BacktestTrade[];
  note: string;
}

export function runBacktest(records: MemoryRecord[], rule: SignalRule, options: Partial<BacktestOptions> = {}): BacktestResult {
  const cfg: BacktestOptions = { horizonMs: 60 * 60_000, winThresholdPct: 50, lateIfAlreadyUpPct: 50, ...options };
  const trades: BacktestTrade[] = [];
  for (const r of records) {
    const pts = [...r.scoreHistory].sort((a, b) => a.t - b.t);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.price === null || !(p.price > 0)) continue;
      // The rule only ever sees the past (frozen copies): no look-ahead possible.
      const past = Object.freeze(pts.slice(0, i).map((x) => Object.freeze({ ...x })));
      if (!rule(Object.freeze({ ...p }), past)) continue;
      const future = pts.filter((x) => x.t > p.t && x.t <= p.t + cfg.horizonMs && x.price !== null && x.price > 0);
      if (!future.length) break; // cannot evaluate without later data
      const prices = future.map((x) => x.price as number);
      const peak = Math.max(...prices), trough = Math.min(...prices);
      const peakAt = future[prices.indexOf(peak)].t;
      trades.push({
        contractId: r.contractId, signalAt: p.t, entry: p.price, exit: prices[prices.length - 1],
        mfePct: (peak / p.price - 1) * 100, maePct: (trough / p.price - 1) * 100, returnPct: (prices[prices.length - 1] / p.price - 1) * 100,
        timeToPeakMs: peakAt - p.t, late: (p.price / r.initial.premium - 1) * 100 >= cfg.lateIfAlreadyUpPct,
      });
      break; // one signal per contract
    }
  }
  const n = trades.length;
  const wins = trades.filter((t) => t.mfePct >= cfg.winThresholdPct).length;
  let equity = 0, peakEq = 0, maxDd = 0;
  for (const t of [...trades].sort((a, b) => a.signalAt - b.signalAt)) {
    equity += t.returnPct;
    peakEq = Math.max(peakEq, equity);
    maxDd = Math.min(maxDd, equity - peakEq);
  }
  return {
    totalSignals: n, winningSignals: wins, losingSignals: n - wins,
    hitRatePct: n >= MIN_SAMPLE_FOR_RATES ? (wins / n) * 100 : null,
    medianReturnPct: median(trades.map((t) => t.returnPct)), averageReturnPct: mean(trades.map((t) => t.returnPct)),
    maximumGainPct: n ? Math.max(...trades.map((t) => t.mfePct)) : 0, maximumLossPct: n ? Math.min(...trades.map((t) => t.maePct)) : 0,
    avgMfePct: mean(trades.map((t) => t.mfePct)), avgMaePct: mean(trades.map((t) => t.maePct)), maxDrawdownPct: maxDd,
    averageTimeToPeakMin: mean(trades.map((t) => t.timeToPeakMs / 60_000)),
    falseSignals: trades.filter((t) => t.mfePct < 10 && t.maePct <= -40).length, lateSignals: trades.filter((t) => t.late).length,
    trades,
    note: n >= MIN_SAMPLE_FOR_RATES ? "Equal-weight, per-signal returns; no fills/slippage modelled." : `Only ${n} signals — hit rate withheld (min ${MIN_SAMPLE_FOR_RATES}).`,
  };
}

// ─────────────────────────── Adaptive calibration ───────────────────────────

export interface CalibrationLogEntry {
  at: number;
  score: "whale" | "early";
  oldWeights: Record<string, number>;
  newWeights: Record<string, number>;
  sampleSize: number;
  trainAuc: number;
  holdoutAucOld: number;
  holdoutAucNew: number;
  accepted: boolean;
  reason: string;
}

/** Rank AUC: probability a random winner outranks a random loser (0.5 = no skill). */
export function rankAuc(scores: number[], labels: boolean[]): number {
  const pos = scores.filter((_, i) => labels[i]), neg = scores.filter((_, i) => !labels[i]);
  if (!pos.length || !neg.length) return 0.5;
  let wins = 0;
  for (const p of pos) for (const q of neg) wins += p > q ? 1 : p === q ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

export function calibrateWeights(
  records: MemoryRecord[],
  which: "whale" | "early",
  current: Record<string, number>,
  factorNameByKey: Record<string, string>,
  opts: { minSample?: number; winThresholdPct?: number; maxStepPct?: number; now?: number } = {},
): { weights: Record<string, number>; log: CalibrationLogEntry } {
  assertWeightsSum100(current, `${which} weights`);
  const minSample = opts.minSample ?? 100, win = opts.winThresholdPct ?? 100, step = opts.maxStepPct ?? 20;
  const sorted = [...records].sort((a, b) => a.firstDiscoveryAt - b.firstDiscoveryAt); // chronological split, no shuffling
  const log = (accepted: boolean, reason: string, weights = current, trainAuc = 0.5, oldA = 0.5, newA = 0.5): CalibrationLogEntry =>
    ({ at: opts.now ?? Date.now(), score: which, oldWeights: { ...current }, newWeights: { ...weights }, sampleSize: sorted.length, trainAuc, holdoutAucOld: oldA, holdoutAucNew: newA, accepted, reason });
  if (sorted.length < minSample) return { weights: { ...current }, log: log(false, `Sample ${sorted.length} < ${minSample}; weights unchanged`) };
  const split = Math.floor(sorted.length * 0.7);
  const train = sorted.slice(0, split), hold = sorted.slice(split);
  const factorsOf = (r: MemoryRecord) => (which === "whale" ? r.initial.whaleFactors : r.initial.earlyFactors);
  const label = (r: MemoryRecord) => r.performance.mfePct >= win;
  const scoreWith = (r: MemoryRecord, w: Record<string, number>) =>
    Object.entries(w).reduce((s, [k, wt]) => s + Math.max(0, factorsOf(r)[factorNameByKey[k]] ?? 0) * wt, 0);
  // Per-factor separation on TRAIN only: mean(winners) − mean(losers).
  const proposed: Record<string, number> = {};
  for (const [k, wt] of Object.entries(current)) {
    const name = factorNameByKey[k];
    const vals = train.map((r) => factorsOf(r)[name] ?? -1);
    const winners = vals.filter((v, i) => v >= 0 && label(train[i])), losers = vals.filter((v, i) => v >= 0 && !label(train[i]));
    const sep = winners.length >= 5 && losers.length >= 5 ? mean(winners) - mean(losers) : 0;
    proposed[k] = Math.max(0, wt * (1 + Math.max(-step, Math.min(step, sep * 100)) / 100));
  }
  // Renormalize to exactly 100 (integers, remainder to the largest weight).
  const total = Object.values(proposed).reduce((a, b) => a + b, 0) || 1;
  const rounded: Record<string, number> = {};
  for (const [k, v] of Object.entries(proposed)) rounded[k] = Math.round((v / total) * 100);
  const diff = 100 - Object.values(rounded).reduce((a, b) => a + b, 0);
  const largest = Object.entries(rounded).sort((a, b) => b[1] - a[1])[0][0];
  rounded[largest] += diff;
  assertWeightsSum100(rounded, "calibrated weights");
  const trainAuc = rankAuc(train.map((r) => scoreWith(r, rounded)), train.map(label));
  const oldA = rankAuc(hold.map((r) => scoreWith(r, current)), hold.map(label));
  const newA = rankAuc(hold.map((r) => scoreWith(r, rounded)), hold.map(label));
  if (newA < oldA) return { weights: { ...current }, log: log(false, "Holdout AUC did not improve; weights unchanged", rounded, trainAuc, oldA, newA) };
  return { weights: rounded, log: log(true, "Holdout AUC improved or equal", rounded, trainAuc, oldA, newA) };
}
