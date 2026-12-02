import {
  buildMarketContext,
  evaluateStockMarketOverlay,
} from "@/lib/engine/v4/marketContext";
import { aggregateBars, evaluateMtfConfluence } from "@/lib/engine/v4/mtfConfluence";
import { DEFAULT_RISK_CONFIG, evaluateRiskPlan } from "@/lib/engine/v4/riskEngine";
import { analyzeOptionsChain, calcBsGreeks, type RawOptionContract } from "@/lib/engine/v4/optionsEngine";
import type { SeedBar } from "@/lib/engine/historySeed";

function trendingBars(dir: 1 | -1, n = 40, startPx = 100): SeedBar[] {
  const out: SeedBar[] = [];
  let px = startPx;
  for (let i = 0; i < n; i++) {
    const open = px;
    const close = Math.max(1, open * (1 + dir * 0.008));
    const high = Math.max(open, close) * 1.003;
    const low = Math.min(open, close) * 0.997;
    out.push({ time: 1_700_000_000_000 + i * 300_000, open, high, low, close, volume: 1_000_000 });
    px = close;
  }
  return out;
}

describe("Batch B — Market Context Engine (#16)", () => {
  it("classifies RISK_OFF regime and emits weak-market warning without erasing strong individual flow", () => {
    const ctx = buildMarketContext(
      {
        SPY: { symbol: "SPY", price: 580, changePct: -1.4, trend: "DOWN" },
        QQQ: { symbol: "QQQ", price: 495, changePct: -1.8, trend: "DOWN" },
        IWM: { symbol: "IWM", price: 220, changePct: -1.1, trend: "DOWN" },
        "^VIX": { symbol: "^VIX", price: 26.5, changePct: 12.0, trend: "UP" },
      },
      {
        SMH: { symbol: "SMH", price: 240, changePct: -2.0, trend: "DOWN" },
      },
    );
    expect(ctx.regime).toBe("RISK_OFF");
    expect(ctx.vixLevel).toBe("STRESS");

    const ov = evaluateStockMarketOverlay("NVDA", 2.2, "CALL", 85, ctx);
    expect(ov.sectorEtf).toBe("SMH");
    expect(ov.rsVsSpy).toBeCloseTo(3.6, 1);
    expect(ov.rsVsSector).toBeCloseTo(4.2, 1);
    expect(ov.outperformingMarket).toBe(true);
    expect(ov.marketWarningEn).toContain("Weak Market Environment");
  });
});

describe("Batch B — Multi-Timeframe 8-TF Confluence (#15)", () => {
  it("detects bullish/bearish conflict between Lower and Higher timeframes", () => {
    const up = trendingBars(1, 35);
    const dn = trendingBars(-1, 35);
    const rep = evaluateMtfConfluence("NVDA", {
      "1m": up,
      "5m": up,
      "15m": up,
      "30m": aggregateBars(up, 30 * 60_000),
      "1h": dn,
      "4h": dn,
      "1d": dn,
      "1w": dn,
    });
    expect(rep.totalFrames).toBe(8);
    expect(rep.conflictWarningEn).toContain("Lower Timeframes Bullish");
  });
});

describe("Batch B — Risk Management Engine (#19)", () => {
  it("scales size down in high volatility and enforces daily loss & max positions caps", () => {
    const normal = evaluateRiskPlan(
      {
        symbol: "NVDA",
        entryPrice: 150,
        stopLoss: 145,
        targetPrice: 162,
        atrPct: 2.5,
        vixPrice: 16,
        dataConfidenceScore: 72,
        optionMidPrice: 4.5,
      },
      DEFAULT_RISK_CONFIG,
    );
    expect(normal.allowed).toBe(true);
    expect(normal.volatilityScale).toBe(1);
    expect(normal.recommendedShares).toBeGreaterThan(0);
    expect(normal.recommendedContracts).toBeGreaterThanOrEqual(1);

    const highVol = evaluateRiskPlan(
      {
        symbol: "NVDA",
        entryPrice: 150,
        stopLoss: 145,
        targetPrice: 162,
        atrPct: 6.5,
        vixPrice: 30,
        dataConfidenceScore: 72,
      },
      DEFAULT_RISK_CONFIG,
    );
    expect(highVol.volatilityScale).toBe(0.5);
    expect(highVol.recommendedShares).toBeLessThan(normal.recommendedShares);

    const blockedDaily = evaluateRiskPlan(
      {
        symbol: "NVDA",
        entryPrice: 150,
        stopLoss: 145,
        targetPrice: 162,
        atrPct: 2.5,
        dataConfidenceScore: 72,
      },
      { ...DEFAULT_RISK_CONFIG, dailyRealizedLoss: 900 },
    );
    expect(blockedDaily.allowed).toBe(false);
    expect(blockedDaily.blockedReasonsAr[0]).toContain("حد الخسارة اليومي");
  });
});

describe("Batch B — Options Intelligence Engine (#17)", () => {
  it("computes Greeks, UOA, Expected Move, rejects deep-OTM lotteries & wide spreads", () => {
    const g = calcBsGreeks(150, 150, 30 / 365, 0.45, "CALL");
    expect(g.delta).toBeGreaterThan(0.48);
    expect(g.delta).toBeLessThan(0.62);
    expect(g.theta).toBeLessThan(0);

    const chain: RawOptionContract[] = [
      // Good liquid ATM/near-ITM CALL with UOA
      {
        contractSymbol: "NVDA261226C00148000",
        type: "CALL",
        strike: 148,
        expiration: "2026-12-26",
        dte: 28,
        bid: 7.4,
        ask: 7.6,
        lastPrice: 7.5,
        volume: 1200,
        openInterest: 400,
        impliedVolatility: 0.44,
      },
      // Cheap deep-OTM lottery ticket -> MUST be rejected
      {
        contractSymbol: "NVDA261226C00220000",
        type: "CALL",
        strike: 220,
        expiration: "2026-12-26",
        dte: 28,
        bid: 0.15,
        ask: 0.2,
        lastPrice: 0.18,
        volume: 500,
        openInterest: 800,
        impliedVolatility: 0.52,
      },
      // Wide spread (>25%) -> MUST be rejected
      {
        contractSymbol: "NVDA261226C00150000",
        type: "CALL",
        strike: 150,
        expiration: "2026-12-26",
        dte: 28,
        bid: 4.0,
        ask: 6.0,
        lastPrice: 5.0,
        volume: 100,
        openInterest: 200,
        impliedVolatility: 0.45,
      },
    ];

    const rep = analyzeOptionsChain("NVDA", 150, "CALL", chain, { realizedVolPct: 40, timing: "EARLY" });
    expect(rep.available).toBe(true);
    expect(rep.excludedDeepOtm).toBe(1);
    expect(rep.excludedWideSpread).toBe(1);
    expect(rep.unusualActivity).toBe(true);
    expect(rep.contracts).toHaveLength(1);
    expect(rep.recommended?.quality).toBe("HIGH");
    expect(rep.expectedMoveUsd).toBeGreaterThan(0);

    // ALL (CALL + PUT) + batched multi-strike large-deal detection
    const multiChain: RawOptionContract[] = [
      ...chain,
      {
        contractSymbol: "NVDA261218C00152000",
        type: "CALL",
        strike: 152,
        expiration: "2026-12-18",
        dte: 20,
        bid: 5.4,
        ask: 5.6,
        lastPrice: 5.5,
        volume: 900,
        openInterest: 300,
        impliedVolatility: 0.45,
      },
      {
        contractSymbol: "NVDA261218P00148000",
        type: "PUT",
        strike: 148,
        expiration: "2026-12-18",
        dte: 20,
        bid: 6.1,
        ask: 6.3,
        lastPrice: 6.2,
        volume: 1100,
        openInterest: 500,
        impliedVolatility: 0.47,
      },
    ];
    const allRep = analyzeOptionsChain("NVDA", 150, "ALL", multiChain, { realizedVolPct: 40 });
    expect(allRep.allContracts.some((c) => c.type === "CALL")).toBe(true);
    expect(allRep.allContracts.some((c) => c.type === "PUT")).toBe(true);
    expect(allRep.largestByVolume.length).toBeGreaterThanOrEqual(2);
    expect(allRep.batchedClusters.some((b) => b.side === "CALL" && b.batchCount >= 2)).toBe(true);
  });
});
