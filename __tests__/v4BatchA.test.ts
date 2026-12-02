import {
  detectUsMarketSession,
  evaluateDataConfidence,
  evaluateWatchdog,
} from "@/lib/engine/v4/dataQuality";
import { analyzeTradeIntelligence } from "@/lib/engine/v4/tradeIntelligence";
import { analyzeInstitutionalSuite } from "@/lib/engine/v4/institutionalEngines";
import { evaluateOpportunity40 } from "@/lib/engine/opportunity40";
import type { SeedBar } from "@/lib/engine/historySeed";
import type { NormalizedTrade } from "@/lib/types/market";

function makeTrade(i: number, price: number, qty: number, side: "buy" | "sell" | "unknown", cls: "bid-ask" | "tick-rule" | "unknown", tsOffsetMs = i * 1000): NormalizedTrade {
  return {
    id: `tr-${i}`,
    venue: "polygon-stocks",
    symbol: "NVDA",
    timestamp: 1_700_000_000_000 + tsOffsetMs,
    localTimestamp: 1_700_000_000_000 + tsOffsetMs,
    price,
    quantity: qty,
    quoteVolume: price * qty,
    side: side as "buy" | "sell",
    classification: cls,
    marketType: "stocks",
  };
}

function makeBars(n = 60, fn?: (i: number) => Partial<SeedBar>): SeedBar[] {
  const out: SeedBar[] = [];
  for (let i = 0; i < n; i++) {
    const base = 100 + Math.sin(i * 0.5) * 0.5;
    out.push({
      time: 1_700_000_000_000 + i * 86_400_000,
      open: base,
      high: base + 1,
      low: base - 1,
      close: base + 0.2,
      volume: 1_000_000,
      ...(fn ? fn(i) : {}),
    });
  }
  return out;
}

describe("Batch A — Data Confidence, 9 US Sessions & Watchdog", () => {
  it("classifies US market session windows accurately", () => {
    // 2026-11-25 (Wednesday, EST = UTC-5)
    expect(detectUsMarketSession(new Date("2026-11-25T13:00:00Z")).window).toBe("PRE_MARKET");  // 08:00 ET
    expect(detectUsMarketSession(new Date("2026-11-25T14:32:00Z")).window).toBe("OPEN_5M");     // 09:32 ET
    expect(detectUsMarketSession(new Date("2026-11-25T15:30:00Z")).window).toBe("MORNING");     // 10:30 ET
    expect(detectUsMarketSession(new Date("2026-11-25T17:30:00Z")).window).toBe("MIDDAY");      // 12:30 ET
    expect(detectUsMarketSession(new Date("2026-11-25T20:15:00Z")).window).toBe("POWER_HOUR");  // 15:15 ET
    expect(detectUsMarketSession(new Date("2026-11-25T22:00:00Z")).window).toBe("AFTER_HOURS"); // 17:00 ET
    expect(detectUsMarketSession(new Date("2026-11-28T16:00:00Z")).window).toBe("CLOSED");      // Saturday
  });

  it("separates Data Confidence cleanly across real quotes vs OHLCV-only vs degraded", () => {
    const high = evaluateDataConfidence({
      provider: "polygon",
      feedMode: "LIVE",
      hasRealTrades: true,
      hasRealQuotes: true,
      hasL2: false,
      quoteClassifiedPct: 88,
      unknownTradePct: 4,
      latencyMs: 120,
      barCount: 120,
      expectedBars: 60,
      staleAgeMs: 2_000,
      recentErrorCount: 0,
    });
    const ohlcv = evaluateDataConfidence({
      provider: "yahoo-ohlcv",
      feedMode: "DELAYED",
      hasRealTrades: false,
      hasRealQuotes: false,
      hasL2: false,
      quoteClassifiedPct: 0,
      unknownTradePct: 0,
      latencyMs: 450,
      barCount: 120,
      expectedBars: 60,
      staleAgeMs: 5_000,
      recentErrorCount: 0,
    });
    expect(high.tier).toBe("HIGH");
    expect(high.score).toBeGreaterThan(80);
    expect(ohlcv.tier).toBe("LIMITED");
    expect(ohlcv.score).toBeLessThan(60);
  });

  it("reports Watchdog HEALTHY / DEGRADED / DATA_FAILURE states", () => {
    const now = 1_700_000_500_000;
    expect(evaluateWatchdog({ lastSuccessAt: now - 5_000, avgLatencyMs: 300, recentTotalFetches: 20, recentErrorFetches: 0, now }).status).toBe("HEALTHY");
    expect(evaluateWatchdog({ lastSuccessAt: now - 5_000, avgLatencyMs: 3200, recentTotalFetches: 20, recentErrorFetches: 4, now }).status).toBe("DEGRADED");
    expect(evaluateWatchdog({ lastSuccessAt: now - 5_000, avgLatencyMs: 400, recentTotalFetches: 20, recentErrorFetches: 12, now }).status).toBe("DATA_FAILURE");
  });
});

describe("Batch A — Trade Intelligence, 6 Delta States & Large Trade Waves", () => {
  it("detects single-outlier suppression vs repeated large-buy waves + dedupes duplicate prints", () => {
    const trades: NormalizedTrade[] = [
      makeTrade(1, 100.0, 50, "buy", "bid-ask", 1_000),
      makeTrade(1, 100.0, 50, "buy", "bid-ask", 1_000), // duplicate
      makeTrade(2, 100.02, 40, "sell", "bid-ask", 2_000),
      makeTrade(3, 100.05, 50, "buy", "bid-ask", 3_000),
      makeTrade(4, 100.08, 45, "buy", "tick-rule", 4_000),
      makeTrade(5, 100.08, 60, "unknown", "unknown", 5_000),
      makeTrade(6, 100.12, 500, "buy", "bid-ask", 6_000), // large wave print 1
      makeTrade(7, 100.18, 650, "buy", "bid-ask", 8_000), // large wave print 2 (within 10s)
      makeTrade(8, 100.25, 700, "buy", "bid-ask", 10_000), // large wave print 3
    ];
    const ti = analyzeTradeIntelligence(trades);
    expect(ti.available).toBe(true);
    expect(ti.dedupedRemoved).toBe(1);
    expect(ti.bidAskCount).toBe(6);
    expect(ti.tickRuleCount).toBe(1);
    expect(ti.unknownCount).toBe(1);
    expect(ti.delta.marketState).toBe("PRICE_UP_DELTA_POS");
    expect(ti.largeTrades.isSingleOutlierOnly).toBe(false);
    expect(ti.largeTrades.repeatedLargeBuying).toBe(true);
    expect(ti.largeTrades.largeTradeWaves).toBeGreaterThanOrEqual(1);
    expect(ti.largeTrades.institutionalActivityScore).toBeGreaterThanOrEqual(50);
  });

  it("identifies Price Down + Positive Delta (buy absorption/accumulation state)", () => {
    const trades = [
      makeTrade(1, 101.0, 100, "sell", "bid-ask", 1_000),
      makeTrade(2, 100.7, 300, "buy", "bid-ask", 2_000),
      makeTrade(3, 100.5, 450, "buy", "bid-ask", 3_000),
      makeTrade(4, 100.4, 500, "buy", "bid-ask", 4_000),
    ];
    const ti = analyzeTradeIntelligence(trades);
    expect(ti.delta.marketState).toBe("PRICE_DOWN_DELTA_POS");
    expect(ti.delta.deltaDivergence).toBe("BULLISH");
  });
});

describe("Batch A — Absorption 0-100, Sweep, Distribution 4 Levels, Stages 0-7 & Hard Entry Gates", () => {
  it("detects Sweep Low Reclaim, Absorption, No-L2 disclosure, and Pre-Wave stages", () => {
    const bars = makeBars(60, (i) => {
      if (i === 59) {
        // Sweep below prior lows (~98.5) and reclaim strong close on 2.6x volume
        return { open: 99.6, high: 100.4, low: 97.4, close: 100.2, volume: 2_600_000 };
      }
      return {};
    });
    const suite = analyzeInstitutionalSuite(bars, {
      spot: 100.2,
      atr: 2.0,
      rvol: 2.6,
      velocityMult: 1.7,
      isEarlyAccum: true,
      accumScore: 76,
      ret5: 1.1,
      ret10: 2.0,
    });
    expect(suite.liquidity.hasL2OrderBook).toBe(false);
    expect(suite.sweep.type).toBe("SWEEP_LOW_RECLAIM");
    expect(suite.sweep.qualityScore).toBeGreaterThan(50);
    expect(suite.absorption.side).toBe("BUY_ABSORPTION");
    expect(suite.absorption.score).toBeGreaterThan(40);
    expect(suite.preWaveStage.stage).toBeGreaterThanOrEqual(2);
  });

  it("blocks entry via Hard Entry Gates on LATE / extended chases", () => {
    const extendedBars = makeBars(60, (i) => {
      const px = i >= 48 ? 100 + (i - 47) * 2.5 : 100;
      return { open: px - 0.5, high: px + 1, low: px - 1, close: px, volume: 2_500_000 };
    });
    const rep = evaluateOpportunity40(extendedBars)!;
    expect(rep.timing).toBe("LATE");
    expect(rep.institutional.preWaveStage.stage).toBeGreaterThanOrEqual(6);
    expect(rep.entryGate.allowed).toBe(false);
    expect(rep.entryGate.blockedReasonsAr.length).toBeGreaterThan(0);
  });
});
