import { classifyStockTrade, FinnhubStocksAdapter, PolygonStocksAdapter } from "@/lib/adapters/stocks";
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

describe("Stock Order Flow 4.0 — No Synthetic Book & 3-Way Trade Classification", () => {
  it("distinguishes real Bid/Ask, Tick Rule estimate, and Unknown trades", () => {
    const now = 1_700_000_100_000;
    const realQ = { bid: 100.0, ask: 100.05, timestamp: now - 500 };

    // 1. Real Bid/Ask hit
    expect(classifyStockTrade(100.05, 100.04, realQ, now)).toEqual({ side: "buy", classification: "bid-ask" });
    expect(classifyStockTrade(100.0, 100.02, realQ, now)).toEqual({ side: "sell", classification: "bid-ask" });

    // 2. Inside spread -> Tick Rule when moved, Unknown when flat
    expect(classifyStockTrade(100.03, 100.02, realQ, now)).toEqual({ side: "buy", classification: "tick-rule" });
    expect(classifyStockTrade(100.02, 100.03, realQ, now)).toEqual({ side: "sell", classification: "tick-rule" });
    expect(classifyStockTrade(100.02, 100.02, realQ, now)).toEqual({ side: "unknown", classification: "unknown" });

    // 3. Stale quote (>5s) or absent quote -> Tick Rule or Unknown
    const staleQ = { bid: 100.0, ask: 100.05, timestamp: now - 10_000 };
    expect(classifyStockTrade(100.05, 100.04, staleQ, now)).toEqual({ side: "buy", classification: "tick-rule" });
    expect(classifyStockTrade(100.05, null, null, now)).toEqual({ side: "unknown", classification: "unknown" });
    expect(classifyStockTrade(100.05, 100.05, null, now)).toEqual({ side: "unknown", classification: "unknown" });
  });

  it("never emits a synthetic order book from FinnhubStocksAdapter prints", () => {
    const trades: NormalizedTrade[] = [];
    const books: NormalizedOrderBook[] = [];
    const adapter = new FinnhubStocksAdapter("NVDA");
    adapter.on("trade", (t: NormalizedTrade) => trades.push(t));
    adapter.on("orderbook", (b: NormalizedOrderBook) => books.push(b));

    const emit = (adapter as unknown as { emitPrint: (p: number, q: number, t: number) => void }).emitPrint.bind(adapter);
    emit(150.0, 100, 1_700_000_000_000);
    emit(150.1, 200, 1_700_000_001_000);
    emit(150.1, 150, 1_700_000_002_000);

    expect(books).toHaveLength(0); // Strictly ZERO synthetic order book
    expect(trades).toHaveLength(3);
    expect(trades[0]!.side).toBe("unknown");
    expect(trades[0]!.classification).toBe("unknown");
    expect(trades[1]!.side).toBe("buy");
    expect(trades[1]!.classification).toBe("tick-rule");
    expect(trades[2]!.side).toBe("unknown");
    expect(trades[2]!.classification).toBe("unknown");
  });

  it("classifies Polygon trades with real Q quotes as bid-ask and emits only real L1", () => {
    const trades: NormalizedTrade[] = [];
    const books: NormalizedOrderBook[] = [];
    const adapter = new PolygonStocksAdapter("NVDA");
    adapter.on("trade", (t: NormalizedTrade) => trades.push(t));
    adapter.on("orderbook", (b: NormalizedOrderBook) => books.push(b));

    const now = 1_700_000_000_000;
    const priv = adapter as unknown as {
      updateRealQuote: (q: { bid: number; ask: number; bidSize?: number; askSize?: number; timestamp: number }) => void;
      emitPrint: (p: number, q: number, t: number) => void;
    };
    priv.updateRealQuote({ bid: 150.0, ask: 150.04, bidSize: 500, askSize: 300, timestamp: now });
    priv.emitPrint(150.04, 120, now + 200);
    priv.emitPrint(150.0, 80, now + 400);

    expect(books).toHaveLength(1); // Only the real L1 quote, never from emitPrint
    expect(trades[0]!.side).toBe("buy");
    expect(trades[0]!.classification).toBe("bid-ask");
    expect(trades[1]!.side).toBe("sell");
    expect(trades[1]!.classification).toBe("bid-ask");
  });

  it("does not pollute footprint candle delta with unknown-direction trades", () => {
    const candle = createEmptyCandle(1_700_000_000_000, "1m");
    applyTradeToCandle(
      candle,
      {
        id: "t1",
        venue: "finnhub-stocks",
        symbol: "NVDA",
        timestamp: 1_700_000_001_000,
        localTimestamp: 1_700_000_001_000,
        price: 150,
        quantity: 500,
        quoteVolume: 75000,
        side: "unknown",
        classification: "unknown",
        marketType: "stocks",
      },
      0.01,
      3,
    );
    expect(candle.volume).toBe(500);
    expect(candle.delta).toBe(0);
    const lvl = candle.levels.get(150)!;
    expect(lvl.askVolume).toBe(0);
    expect(lvl.bidVolume).toBe(0);
    expect(lvl.unknownVolume).toBe(500);
  });
});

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
