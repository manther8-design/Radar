// ============================================================
// PHASE 8 & #20 — Walk-Forward Backtesting Engine + Early Detection Benchmark
// Strict zero look-ahead bias (bars.slice(0, i + 1) only),
// next-bar open entry, round-trip slippage/spread/commission,
// MFE / MAE / Avg R / Sharpe / Time-to-Move / Early Detection Score /
// Missed Opportunity & False Signal Rates / Weekday Breakdown /
// Per-Engine Early Detection Benchmark + Out-of-Sample Validation.
// ============================================================

import type { SeedBar } from "@/lib/engine/historySeed";
import {
  DEFAULT_WEIGHTS_40,
  evaluateOpportunity40,
  type Direction40,
  type Grade40,
  type ScoreWeights40,
  type Timing40,
} from "@/lib/engine/opportunity40";

export interface BacktestTrade40 {
  entryTime: number;
  exitTime: number;
  weekday: string;
  direction: Direction40;
  score: number;
  grade: Grade40;
  timing: Timing40;
  preWaveStage: number;
  entryPrice: number;
  exitPrice: number;
  exitReason: "STOP" | "TARGET" | "TIME";
  netReturnPct: number;
  rMultiple: number;
  mfePct: number;
  maePct: number;
  timeToMoveBars: number | null; // bars until price reached >= +1R favorable
  earlyAccum: boolean;
}

export interface BacktestMetrics40 {
  trades: number;
  winRatePct: number;
  avgWinPct: number;
  avgLossPct: number;
  expectancyPct: number;
  avgR: number;
  sharpeRatio: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  avgMfePct: number;
  avgMaePct: number;
  avgTimeToMoveBars: number | null;
  falseSignalRatePct: number;
  earlyDetectionScore: number; // 0..100 benchmark score, shrunk toward 50 for small samples
  /** Unshrunk score (before the sample-size adjustment). */
  earlyDetectionRaw?: number;
}

export interface BacktestReport40 {
  symbol: string;
  barsTested: number;
  minScore: number;
  holdBars: number;
  roundTripCostPct: number;
  lookAheadBias: string;
  missedOpportunityRatePct: number;
  overall: BacktestMetrics40;
  breakdown: {
    aPlusAndA: BacktestMetrics40;
    earlyAndBreakout: BacktestMetrics40;
    lateSignals: BacktestMetrics40;
  };
  ablation: {
    rvolOnly: BacktestMetrics40;
    accumulationOnly: BacktestMetrics40;
    absorptionOnly: BacktestMetrics40;
    sweepOnly: BacktestMetrics40;
    combined: BacktestMetrics40;
  };
  byWeekday: Record<string, BacktestMetrics40>;
  recentTrades: BacktestTrade40[];
}

export interface OutOfSampleValidation40 {
  symbol: string;
  inSampleBars: number;
  outOfSampleBars: number;
  baselineOos: BacktestMetrics40;
  candidateOos: BacktestMetrics40;
  improved: boolean;
  verdictAr: string;
}

interface SimRec {
  netReturnPct: number;
  rMultiple: number;
  mfePct: number;
  maePct: number;
  timeToMoveBars: number | null;
  earlySignal: boolean;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

function summarize(recs: SimRec[]): BacktestMetrics40 {
  if (!recs.length) {
    return {
      trades: 0,
      winRatePct: 0,
      avgWinPct: 0,
      avgLossPct: 0,
      expectancyPct: 0,
      avgR: 0,
      sharpeRatio: 0,
      totalReturnPct: 0,
      maxDrawdownPct: 0,
      profitFactor: 0,
      avgMfePct: 0,
      avgMaePct: 0,
      avgTimeToMoveBars: null,
      falseSignalRatePct: 0,
      earlyDetectionScore: 0,
    };
  }
  const rets = recs.map((r) => r.netReturnPct);
  const wins = rets.filter((r) => r > 0);
  const losses = rets.filter((r) => r <= 0);
  let eq = 100;
  let peak = 100;
  let maxDd = 0;
  for (const r of rets) {
    eq *= 1 + r / 100;
    if (eq > peak) peak = eq;
    const dd = ((peak - eq) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
  }
  const gw = wins.reduce((a, b) => a + b, 0);
  const gl = Math.abs(losses.reduce((a, b) => a + b, 0));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(rets.length - 1, 1);
  const std = Math.sqrt(variance);
  const sharpe = std > 0 ? Number(((mean / std) * Math.sqrt(50)).toFixed(2)) : 0; // ~50 trades/yr scaling

  const avgR = Number((recs.reduce((a, b) => a + b.rMultiple, 0) / recs.length).toFixed(2));
  const avgMfe = Number((recs.reduce((a, b) => a + b.mfePct, 0) / recs.length).toFixed(2));
  const avgMae = Number((recs.reduce((a, b) => a + b.maePct, 0) / recs.length).toFixed(2));
  const ttmVals = recs.map((r) => r.timeToMoveBars).filter((v): v is number => v !== null);
  const avgTtm = ttmVals.length ? Number((ttmVals.reduce((a, b) => a + b, 0) / ttmVals.length).toFixed(1)) : null;

  // False signal = stopped out or never achieved +1% favorable excursion while losing
  const falseCount = recs.filter((r) => r.netReturnPct <= 0 && r.mfePct < 1.0).length;
  const falseSignalRatePct = Number(((falseCount / recs.length) * 100).toFixed(1));

  const earlyShare = recs.filter((r) => r.earlySignal).length / recs.length;
  const mfeMaeRatio = avgMfe / Math.max(Math.abs(avgMae), 0.5);
  const earlyScore = Math.round(
    clamp(
      earlyShare * 35 +
        Math.min(35, mfeMaeRatio * 18) +
        Math.max(0, 30 - falseSignalRatePct * 0.4),
    ),
  );

  // Small samples can't earn an extreme score: shrink toward neutral 50 until ~15+ trades.
  const n = recs.length;
  const shrunk = Math.round(50 + (earlyScore - 50) * (n / (n + 15)));

  return {
    trades: recs.length,
    winRatePct: Number(((wins.length / recs.length) * 100).toFixed(1)),
    avgWinPct: wins.length ? Number((gw / wins.length).toFixed(2)) : 0,
    avgLossPct: losses.length ? Number((losses.reduce((a, b) => a + b, 0) / losses.length).toFixed(2)) : 0,
    expectancyPct: Number(mean.toFixed(2)),
    avgR,
    sharpeRatio: sharpe,
    totalReturnPct: Number((eq - 100).toFixed(2)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : gw > 0 ? 99 : 0,
    avgMfePct: avgMfe,
    avgMaePct: avgMae,
    avgTimeToMoveBars: avgTtm,
    falseSignalRatePct,
    earlyDetectionScore: shrunk,
    earlyDetectionRaw: earlyScore,
  };
}

export function runWalkForwardBacktest40(
  symbol: string,
  bars: SeedBar[],
  opts?: {
    minScore?: number;
    holdBars?: number;
    slippageBps?: number;
    spreadBps?: number;
    commissionBps?: number;
    weights?: Partial<ScoreWeights40>;
  },
): BacktestReport40 {
  const minScore = opts?.minScore ?? 65;
  const holdBars = opts?.holdBars ?? 5;
  const frictionPct = ((opts?.slippageBps ?? 10) + (opts?.spreadBps ?? 8) + (opts?.commissionBps ?? 2)) * 2 / 100;
  const weights = { ...DEFAULT_WEIGHTS_40, ...(opts?.weights ?? {}) };

  const trades: BacktestTrade40[] = [];
  const rvolRecs: SimRec[] = [];
  const accumRecs: SimRec[] = [];
  const absorbRecs: SimRec[] = [];
  const sweepRecs: SimRec[] = [];

  // Missed opportunities: bars that start a >=5% move (either direction) within holdBars,
  // counted as caught when the combined engine gave a same-direction signal on that bar
  // or up to CATCH_WINDOW evaluated bars earlier (an early entry still catches the move).
  let bigMovesTotal = 0;
  let bigMovesCaught = 0;
  const CATCH_WINDOW = 2;
  let lastCallSignal = -Infinity;
  let lastPutSignal = -Infinity;

  let i = 30;
  while (i < bars.length - 2) {
    const hist = bars.slice(0, i + 1); // ZERO LOOK-AHEAD
    const rep = evaluateOpportunity40(hist, { weights });
    const nxt = bars[i + 1]!;
    const entryPrice = nxt.open;
    const lookEnd = Math.min(i + holdBars, bars.length - 1);
    // Outcome measurement only (never fed to the engine).
    const fwd = bars.slice(i + 1, lookEnd + 1);
    const fwdMaxUp = (Math.max(...fwd.map((b) => b.high)) / entryPrice - 1) * 100;
    const fwdMaxDown = (1 - Math.min(...fwd.map((b) => b.low)) / entryPrice) * 100;
    const bigUp = fwdMaxUp >= 5.0;
    const bigDown = fwdMaxDown >= 5.0;
    const fired = !!rep && rep.score >= minScore && (rep.direction === "CALL" || rep.direction === "PUT");
    if (fired && rep!.direction === "CALL") lastCallSignal = i;
    if (fired && rep!.direction === "PUT") lastPutSignal = i;
    if (bigUp) { bigMovesTotal++; if (i - lastCallSignal <= CATCH_WINDOW) bigMovesCaught++; }
    if (bigDown) { bigMovesTotal++; if (i - lastPutSignal <= CATCH_WINDOW) bigMovesCaught++; }
    if (!rep) {
      i++;
      continue;
    }

    const stopLoss = rep.plan.stopLoss;
    const tp2 = rep.plan.targets[1] ?? null;
    const riskDist = stopLoss ? Math.max(Math.abs(entryPrice - stopLoss), entryPrice * 0.01) : entryPrice * 0.03;


    const sim = (side: "CALL" | "PUT", earlyFlag: boolean) => {
      let exitIdx = lookEnd;
      let exitPrice = bars[exitIdx]!.close;
      let exitReason: "STOP" | "TARGET" | "TIME" = "TIME";
      let mfe = 0;
      let mae = 0;
      let ttm: number | null = null;
      const oneRPct = (riskDist / entryPrice) * 100;

      for (let j = i + 1; j <= lookEnd; j++) {
        const b = bars[j]!;
        const fav = side === "CALL" ? ((b.high / entryPrice) - 1) * 100 : (1 - b.low / entryPrice) * 100;
        const adv = side === "CALL" ? ((b.low / entryPrice) - 1) * 100 : (1 - b.high / entryPrice) * 100;
        if (fav > mfe) mfe = fav;
        if (adv < mae) mae = adv;
        if (ttm === null && fav >= oneRPct) ttm = j - i;

        if (side === "CALL") {
          if (stopLoss && b.low <= stopLoss) {
            exitPrice = stopLoss;
            exitReason = "STOP";
            exitIdx = j;
            break;
          }
          if (tp2 && b.high >= tp2) {
            exitPrice = tp2;
            exitReason = "TARGET";
            exitIdx = j;
            break;
          }
        } else {
          if (stopLoss && b.high >= stopLoss) {
            exitPrice = stopLoss;
            exitReason = "STOP";
            exitIdx = j;
            break;
          }
          if (tp2 && b.low <= tp2) {
            exitPrice = tp2;
            exitReason = "TARGET";
            exitIdx = j;
            break;
          }
        }
      }
      const rawRet = (side === "CALL" ? exitPrice / entryPrice - 1 : 1 - exitPrice / entryPrice) * 100;
      const net = Number((rawRet - frictionPct).toFixed(2));
      const rMult = Number((net / Math.max(oneRPct, 0.5)).toFixed(2));
      return {
        rec: {
          netReturnPct: net,
          rMultiple: rMult,
          mfePct: Number(mfe.toFixed(2)),
          maePct: Number(mae.toFixed(2)),
          timeToMoveBars: ttm,
          earlySignal: earlyFlag,
        },
        exitPrice,
        exitReason,
        exitIdx,
      };
    };

    const isEarly = rep.timing === "EARLY" || rep.timing === "PRE-BREAKOUT" || rep.institutional.preWaveStage.inTargetZone;
    if (rep.rvol >= 1.6 && rep.direction === "CALL") rvolRecs.push(sim("CALL", isEarly).rec);
    if (rep.accumulation.isEarlyAccumulation) accumRecs.push(sim("CALL", true).rec);
    if (rep.institutional.absorption.side === "BUY_ABSORPTION") absorbRecs.push(sim("CALL", isEarly).rec);
    if (rep.institutional.sweep.type === "SWEEP_LOW_RECLAIM" || rep.institutional.sweep.type === "FAILED_BREAKDOWN") {
      sweepRecs.push(sim("CALL", true).rec);
    }

    if ((rep.direction === "CALL" || rep.direction === "PUT") && rep.score >= minScore) {
      const res = sim(rep.direction, isEarly);
      const wd = WEEKDAYS[new Date(nxt.time).getUTCDay()] ?? "Mon";
      trades.push({
        entryTime: nxt.time,
        exitTime: bars[res.exitIdx]!.time,
        weekday: wd,
        direction: rep.direction,
        score: rep.score,
        grade: rep.grade,
        timing: rep.timing,
        preWaveStage: rep.institutional.preWaveStage.stage,
        entryPrice: Number(entryPrice.toFixed(2)),
        exitPrice: Number(res.exitPrice.toFixed(2)),
        exitReason: res.exitReason,
        netReturnPct: res.rec.netReturnPct,
        rMultiple: res.rec.rMultiple,
        mfePct: res.rec.mfePct,
        maePct: res.rec.maePct,
        timeToMoveBars: res.rec.timeToMoveBars,
        earlyAccum: rep.accumulation.isEarlyAccumulation,
      });
      i = res.exitIdx + 1;
    } else {
      i++;
    }
  }

  const toSim = (t: BacktestTrade40): SimRec => ({
    netReturnPct: t.netReturnPct,
    rMultiple: t.rMultiple,
    mfePct: t.mfePct,
    maePct: t.maePct,
    timeToMoveBars: t.timeToMoveBars,
    earlySignal: t.timing === "EARLY" || t.timing === "PRE-BREAKOUT" || t.preWaveStage <= 3,
  });

  const byWeekday: Record<string, BacktestMetrics40> = {};
  for (const d of ["Mon", "Tue", "Wed", "Thu", "Fri"]) {
    byWeekday[d] = summarize(trades.filter((t) => t.weekday === d).map(toSim));
  }

  const missedRate =
    bigMovesTotal > 0 ? Number((((bigMovesTotal - bigMovesCaught) / bigMovesTotal) * 100).toFixed(1)) : 0;

  return {
    symbol,
    barsTested: bars.length,
    minScore,
    holdBars,
    roundTripCostPct: Number(frictionPct.toFixed(3)),
    lookAheadBias: "NONE (strict prefix bars[0..i], next-bar open fill, OHLCV without fake ticks)",
    missedOpportunityRatePct: missedRate,
    overall: summarize(trades.map(toSim)),
    breakdown: {
      aPlusAndA: summarize(trades.filter((t) => t.grade === "A+" || t.grade === "A").map(toSim)),
      earlyAndBreakout: summarize(
        trades.filter((t) => t.timing === "EARLY" || t.timing === "PRE-BREAKOUT" || t.timing === "BREAKOUT").map(toSim),
      ),
      lateSignals: summarize(trades.filter((t) => t.timing === "LATE").map(toSim)),
    },
    ablation: {
      rvolOnly: summarize(rvolRecs),
      accumulationOnly: summarize(accumRecs),
      absorptionOnly: summarize(absorbRecs),
      sweepOnly: summarize(sweepRecs),
      combined: summarize(trades.map(toSim)),
    },
    byWeekday,
    recentTrades: trades.slice(-15),
  };
}

/** Phase #21: Out-of-Sample validation comparing baseline vs candidate weights strictly on unseen tail bars. */
export function validateWeightsOutOfSample(
  symbol: string,
  bars: SeedBar[],
  candidateWeights: ScoreWeights40,
  minScore = 60,
): OutOfSampleValidation40 {
  const split = Math.max(45, Math.floor(bars.length * 0.65));
  const oosSlice = bars.slice(Math.max(0, split - 30)); // 30-bar warmup prefix, trades start strictly in OOS
  const baseRep = runWalkForwardBacktest40(symbol, oosSlice, { minScore, weights: DEFAULT_WEIGHTS_40 });
  const candRep = runWalkForwardBacktest40(symbol, oosSlice, { minScore, weights: candidateWeights });

  const improved =
    candRep.overall.trades >= 3 &&
    candRep.overall.expectancyPct >= baseRep.overall.expectancyPct &&
    candRep.overall.maxDrawdownPct <= baseRep.overall.maxDrawdownPct + 3;

  return {
    symbol,
    inSampleBars: split,
    outOfSampleBars: bars.length - split,
    baselineOos: baseRep.overall,
    candidateOos: candRep.overall,
    improved,
    verdictAr: improved
      ? "✓ الأوزان المقترحة حققت أداءً أفضل أو مكافئاً خارج العينة (Out-of-Sample) — آمنة للتطبيق."
      : "⚠️ الأوزان المقترحة لم تتفوق خارج العينة (Out-of-Sample) — يُفضّل الإبقاء على الأوزان المستقرة لمنع Overfitting.",
  };
}
