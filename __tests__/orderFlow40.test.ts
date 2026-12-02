import {
  DEFAULT_WEIGHTS_40,
  classifyAlertState40,
  evaluateOpportunity40,
} from "@/lib/engine/opportunity40";
import { runWalkForwardBacktest40 } from "@/lib/engine/backtest40";
import { computeSuggestedWeights40, type LoggedSignal40 } from "@/lib/store/radar40Store";
import { applyTradeToCandle, createEmptyCandle } from "@/lib/engine/orderFlowEngine";
import type { SeedBar } from "@/lib/engine/historySeed";
import type { NormalizedOrderBook, NormalizedTrade } from "@/lib/types/market";

function makeBars(regime: "early_accum" | "late_run" | "sell_pressure", n = 90): SeedBar[] {
  const out: SeedBar[] = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const wave = Math.sin(i * 1.15) * 0.007;
    let drift = 0.0002;
    let vol = 1_000_000;
    let amp = 0.011;
    if (regime === "early_accum") {
      drift = i < n - 8 ? 0.0002 : 0.0022;
      vol = 1_000_000 * (i < n - 5 ? 1 : 2.8);
      amp = i < n - 10 ? 0.011 : 0.007;
    } else if (regime === "late_run") {
      drift = i >= n - 12 ? 0.022 : 0.001;
      vol = 1_500_000 * (i < n - 5 ? 1.1 : 2.3);
      amp = 0.024;
    } else {
      drift = i >= n - 12 ? -0.004 : 0.0004;
      vol = 1_100_000 * (i < n - 5 ? 1 : 2.5);
      amp = 0.018;
    }
    const open = px;
    let close = Math.max(1, open * (1 + drift + wave));
    const high = Math.max(open, close) * (1 + amp * 0.6);
    const low = Math.min(open, close) * (1 - amp * 0.6);
    if (regime === "early_accum" && i >= n - 5) close = low + (high - low) * 0.84;
    if (regime === "sell_pressure" && i >= n - 5) close = low + (high - low) * 0.16;
    out.push({ time: 1_700_000_000_000 + i * 86_400_000, open, high, low, close, volume: vol });
    px = close;
  }
  return out;
}

// The 3-way core trade-classification block from the Cursor branch is not ported: this codebase
// classifies prints in lib/marketdata/tradeClassifier.ts (covered by phase4_equityFlow.test.ts).

describe("Stock Order Flow 4.0 — Institutional 100-pt Scoring, Backtester & Calibration", () => {
  it("sums default institutional weights to 100", () => {
    const sum = Object.values(DEFAULT_WEIGHTS_40).reduce((a, b) => a + b, 0);
    expect(sum).toBe(100);
  });

  it("prioritizes Early Accumulation over LATE chase and generates Targets 1-6", () => {
    const early = evaluateOpportunity40(makeBars("early_accum"))!;
    const late = evaluateOpportunity40(makeBars("late_run"))!;
    const sell = evaluateOpportunity40(makeBars("sell_pressure"))!;

    expect(early.scoreBasis).toBe("OHLCV_ONLY_NO_TS");
    expect(early.scoreBreakdown.orderFlowPressure).toBeNull();
    expect(early.scoreBreakdown.deltaStrength).toBeNull();
    expect(early.accumulation.isEarlyAccumulation).toBe(true);
    expect(["EARLY", "PRE-BREAKOUT"]).toContain(early.timing);
    expect(early.plan.targets).toHaveLength(6);

    expect(late.timing).toBe("LATE");
    expect(late.latePenalty).toBeGreaterThan(0);
    expect(early.priorityRank).toBeGreaterThan(late.priorityRank);

    expect(sell.direction).toBe("PUT");
    expect(classifyAlertState40({ ...early, direction: "WAIT", score: 45, rvol: 0.9, accumulation: { ...early.accumulation, isEarlyAccumulation: false } }, "OPPORTUNITY")).toBe("EXIT_CANCEL");
  });

  it("runs walk-forward backtester with zero look-ahead bias", () => {
    const rep = runWalkForwardBacktest40("NVDA", makeBars("early_accum", 110), { minScore: 55, holdBars: 5 });
    expect(rep.lookAheadBias).toContain("NONE");
    expect(rep.barsTested).toBe(110);
    expect(rep.ablation).toHaveProperty("rvolOnly");
    expect(rep.ablation).toHaveProperty("accumulationOnly");
    expect(rep.ablation).toHaveProperty("combined");
  });

  it("regularizes weight calibration and requires >= 12 evaluated signals", () => {
    const sample: LoggedSignal40[] = Array.from({ length: 14 }, (_, i) => ({
      id: `s-${i}`,
      ts: 1_700_000_000_000 + i * 60_000,
      symbol: "NVDA",
      direction: "CALL",
      score: 75,
      grade: "B",
      timing: "EARLY",
      earlyAccum: true,
      rvol: 2.1,
      entryPrice: 100,
      factors: {
        orderFlowPressure: null,
        volumeAbnormality: i % 2 === 0 ? 85 : 40,
        deltaStrength: null,
        accumulationDetection: i % 2 === 0 ? 80 : 35,
        momentumAcceleration: 65,
        technicalStructure: 70,
        liquidityConditions: 80,
        entryTiming: 90,
        riskReward: 75,
      },
      outcomePct: i % 2 === 0 ? 4.2 : -2.1,
      status: i % 2 === 0 ? "WIN" : "LOSS",
    }));
    const res = computeSuggestedWeights40(sample, DEFAULT_WEIGHTS_40);
    expect(res.ready).toBe(true);
    const sum = Object.values(res.suggested).reduce((a, b) => a + b, 0);
    expect(Math.round(sum)).toBe(100);
  });
});
