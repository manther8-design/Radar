import { normalizeMassiveChain, normalizeMassiveTrades, normalizeMassiveQuotes, toMillis, isValidUnderlying, isValidOptionTicker } from "@/lib/providers/options/massive";
import { ProviderRegistry, RateLimiter, SubscriptionManager, backoffMs } from "@/lib/providers/registry";
import type { DataProvider, ProviderStatus } from "@/lib/providers/types";
import { ContractMemory, InMemoryStorage, type MemoryRecord, type ScorePoint } from "@/lib/options/contractMemory";
import { summarizeOutcomes, runBacktest, calibrateWeights, rankAuc, precursorAnalysis, MIN_SAMPLE_FOR_RATES } from "@/lib/options/historical";
import { marketContext, integrateOpportunity, buildOptionsSetup } from "@/lib/options/integrated";
import { OptionsHunterEngine } from "@/lib/options/hunterEngine";
import { DEFAULT_WHALE_WEIGHTS } from "@/lib/options/scoring";
import { T0, MIN, contract, chainRow, quote, trade, underlying } from "./helpers/optionsFixtures";

const NS = (ms: number) => ms * 1_000_000;

const snapshotFixture = {
  status: "OK",
  results: [
    {
      details: { ticker: "O:XYZ260320C00025000", contract_type: "call", strike_price: 25, expiration_date: "2026-03-20", shares_per_contract: 100 },
      day: { volume: 1200, last_updated: NS(T0) },
      open_interest: 3400, implied_volatility: 0.64,
      greeks: { delta: 0.31, gamma: 0.08, theta: -0.012, vega: 0.02 },
      last_quote: { bid: 0.21, ask: 0.23, bid_size: 40, ask_size: 55, last_updated: NS(T0), timeframe: "REAL-TIME" },
      last_trade: { price: 0.23, size: 10, sip_timestamp: NS(T0 - 1000), timeframe: "REAL-TIME" },
      underlying_asset: { price: 24.4, ticker: "XYZ" },
    },
    { details: { ticker: "O:XYZ260320P00020000", contract_type: "put", strike_price: 20, expiration_date: "2026-03-20" }, day: { volume: 5 }, open_interest: 10, greeks: {} },
    { details: { ticker: "O:XYZ260320C00030000", contract_type: "put", strike_price: 30, expiration_date: "2026-03-20" } }, // inconsistent type
    { details: { ticker: "nonsense" } },
    { details: { ticker: "O:XYZ1260320C00025000", contract_type: "call", strike_price: 25, expiration_date: "2026-03-20" } }, // adjusted root, no multiplier
  ],
};

describe("Massive options adapter (normalizers)", () => {
  it("normalizes a chain snapshot and rejects inconsistent / unparseable rows", () => {
    const n = normalizeMassiveChain(snapshotFixture, T0);
    expect(n.rows).toHaveLength(2);
    expect(n.rejected).toBe(3);
    const c = n.rows[0];
    expect(c.contract).toMatchObject({ id: "O:XYZ260320C00025000", right: "call", strike: 25, multiplier: 100 });
    expect(c.quote).toMatchObject({ bid: 0.21, ask: 0.23, timestamp: T0 });
    expect(c.lastTrade).toMatchObject({ price: 0.23, timestamp: T0 - 1000 });
    expect(c.greeks.delta).toBe(0.31);
    expect(n.mode).toBe("live");
    expect(n.hasQuotes && n.hasTrades && n.hasGreeks).toBe(true);
  });
  it("keeps missing fields null (plan without quotes/trades) instead of inventing them", () => {
    const put = normalizeMassiveChain(snapshotFixture, T0).rows[1];
    expect(put.quote).toBeNull();
    expect(put.lastTrade).toBeNull();
    expect(put.greeks.delta).toBeNull();
    expect(put.impliedVolatility).toBeNull();
  });
  it("labels delayed data", () => {
    const delayed = JSON.parse(JSON.stringify(snapshotFixture));
    delayed.results[0].last_quote.timeframe = "DELAYED";
    expect(normalizeMassiveChain(delayed, T0).mode).toBe("delayed");
    expect(normalizeMassiveChain({ results: [] }, T0).mode).toBe("none");
    expect(normalizeMassiveChain(null, T0).rows).toHaveLength(0);
  });
  it("normalizes trades and quotes; drops invalid ones", () => {
    const t = normalizeMassiveTrades({ results: [
      { price: 0.25, size: 50, sip_timestamp: NS(T0 + 2000), exchange: 300, conditions: [209] },
      { price: 0.24, size: 10, sip_timestamp: NS(T0 + 1000), exchange: 301 },
      { price: 0, size: 10, sip_timestamp: NS(T0) },
      { price: 0.2, size: 10 },
    ] }, "O:XYZ260320C00025000");
    expect(t.trades.map((x) => x.timestamp)).toEqual([T0 + 1000, T0 + 2000]);
    expect(t.rejected).toBe(2);
    const q = normalizeMassiveQuotes({ results: [{ bid_price: 0.3, ask_price: 0.2, sip_timestamp: NS(T0) }, { bid_price: 0, ask_price: 0.05, sip_timestamp: NS(T0) }] }, "x");
    expect(q.quotes).toHaveLength(1); // crossed rejected, no-bid kept
    expect(q.rejected).toBe(1);
  });
  it("converts timestamps and validates inputs", () => {
    expect(toMillis(NS(T0))).toBe(T0);
    expect(toMillis(T0)).toBe(T0);
    expect(toMillis(T0 / 1000)).toBe(T0);
    expect(toMillis(null)).toBeNull();
    expect(isValidUnderlying("AAPL")).toBe(true);
    expect(isValidUnderlying("../etc")).toBe(false);
    expect(isValidOptionTicker("O:AAPL251219C00200000")).toBe(true);
    expect(isValidOptionTicker("O:AAPL/../x")).toBe(false);
  });
});

describe("Provider registry & utilities", () => {
  const fake = (id: string, caps: DataProvider["capabilities"], state: ProviderStatus["state"]): DataProvider => ({
    id, label: id, capabilities: caps,
    start: async () => {}, stop: async () => {}, subscribe: async () => {}, unsubscribe: async () => {}, reconnect: async () => {}, heartbeat: () => {},
    status: () => ({ id, label: id, state, capabilities: [...caps], coverage: "unknown", lastEventAt: null, lastHeartbeatAt: null, latencyMs: null, subscriptions: 0, errors: 0 }),
  });
  it("selects providers by capability, skipping failed ones, and honours preference", () => {
    const r = new ProviderRegistry();
    r.register(fake("a", ["options-chain"], "error"));
    r.register(fake("b", ["options-chain", "options-trades"], "live"));
    r.register(fake("c", ["equity-trades"], "live"));
    expect(r.for("options-chain")?.id).toBe("b");
    expect(r.for("historical")).toBeUndefined();
    r.prefer("options-chain", "a");
    expect(r.for("options-chain")?.id).toBe("a");
    expect(() => r.prefer("equity-quotes", "c")).toThrow();
    expect(() => r.register(fake("a", [], "idle"))).toThrow("already registered");
  });
  it("rate-limits with a token bucket", () => {
    const rl = new RateLimiter(2, 1, 0);
    expect(rl.tryTake(0)).toBe(true);
    expect(rl.tryTake(0)).toBe(true);
    expect(rl.tryTake(0)).toBe(false);
    expect(rl.waitMs(0)).toBe(1000);
    expect(rl.tryTake(1000)).toBe(true);
  });
  it("manages subscriptions with ref counts, priority eviction and hard limits", () => {
    const s = new SubscriptionManager(2);
    s.add("aapl", 1); s.add("AAPL", 1); s.add("msft", 0);
    expect(s.size).toBe(2);
    expect(s.add("NVDA", 5).evicted).toBe("MSFT");
    expect(() => s.add("TSLA", 0)).toThrow("limit");
    expect(s.remove("AAPL")).toBe(false);
    expect(s.remove("AAPL")).toBe(true);
  });
  it("backs off exponentially with a cap", () => {
    expect(backoffMs(0, 1000, 60_000, () => 1)).toBe(1000);
    expect(backoffMs(3, 1000, 60_000, () => 1)).toBe(8000);
    expect(backoffMs(20, 1000, 60_000, () => 0)).toBe(30_000);
  });
});

// ── Memory / backtest fixtures ──
function rec(id: string, at: number, prices: number[], o: Partial<MemoryRecord["initial"]> = {}, stepMs = MIN, early = 70): MemoryRecord {
  const base = prices[0];
  const scoreHistory: ScorePoint[] = prices.map((p, i) => ({ t: at + i * stepMs, price: p, whale: 60, early: i === 0 ? early : early - 5, acceleration: 50, explosion: 40, trap: 10, quality: 60, dataConfidence: 80, volumeRatio5m: 4, lifecycle: "WATCHING", phase: "ACTIVE" }));
  const peak = Math.max(...prices), trough = Math.min(...prices);
  return {
    contractId: id, underlying: "XYZ", right: "call", strike: 25, expiration: "2026-03-20", firstDiscoveryAt: at, firstUnusualAt: at,
    initial: { premium: base, volume: 100, openInterest: 1000, iv: 0.6, spreadPct: 8, delta: 0.3, underlyingPrice: 24, dte: 18, otmPct: 3, whale: 60, early, acceleration: 50, trap: 10, quality: 60, dataConfidence: 80, volumeRatio5m: 4, largeTrades15m: 2, tradeLevel: true, whaleFactors: { "Large Trade Size": 0.5 }, earlyFactors: {}, ...o },
    performance: { horizons: {}, priceAtClose: null, peakPremium: peak, peakAt: at + prices.indexOf(peak) * stepMs, troughPremium: trough, mfePct: (peak / base - 1) * 100, maePct: (trough / base - 1) * 100, timeToPeakMs: prices.indexOf(peak) * stepMs, drawdownFromPeakPct: (prices[prices.length - 1] / peak - 1) * 100, lastPrice: prices[prices.length - 1], lastAt: at + (prices.length - 1) * stepMs, completed: true },
    scoreHistory, lifecycleEvents: [], dataSource: "test",
  };
}

describe("Contract memory", () => {
  it("records discovery once and tracks horizons, MFE/MAE, peak and drawdown", () => {
    const h = new OptionsHunterEngine({ mode: "aggressive" });
    h.setFeedStatus({ provider: "t", mode: "live", connected: true, tradeLevel: true, quotes: true, greeks: true, lastEventAt: T0, latencyMs: 50 });
    const c = contract();
    for (let i = 0; i <= 120; i++) { const t = T0 + i * 30_000; h.ingestChain([chainRow(c, t, { dayVolume: 3 })], t); h.setUnderlying(underlying("XYZ", t)); }
    const storage = new InMemoryStorage();
    const mem = new ContractMemory(storage);
    let t = T0 + 61 * MIN;
    const prices = [0.22, 0.24, 0.3, 0.45, 0.4, 0.33];
    for (let k = 0; k < prices.length; k++) {
      for (let i = 0; i < 4; i++, t += 15_000) {
        h.ingestQuote(quote(c, t - 100, +(prices[k] - 0.02).toFixed(2), prices[k]));
        h.ingestTrade(trade(c, t, prices[k], 200));
      }
      mem.observe(h.evaluate(t).rows, t, "test");
    }
    const r = mem.all()[0];
    expect(mem.all()).toHaveLength(1);
    expect(r.initial.premium).toBe(0.22);
    expect(r.performance.peakPremium).toBe(0.45);
    expect(r.performance.mfePct).toBeCloseTo(104.5, 0);
    expect(r.performance.drawdownFromPeakPct).toBeLessThan(-20);
    expect(r.performance.horizons["1m"]).toBeDefined();
    expect(r.performance.horizons["5m"]).toBeDefined();
    expect(Object.keys(r.initial.whaleFactors).length).toBe(10);
    mem.flush();
    expect(new ContractMemory(storage).all()).toHaveLength(1); // persisted
  });
  it("enforces retention limits", () => {
    const storage = new InMemoryStorage();
    storage.save(Array.from({ length: 10 }, (_, i) => rec(`c${i}`, T0 + i, [0.2, 0.3])));
    const mem = new ContractMemory(storage, { maxRecords: 5, maxAgeMs: 1e12, maxScorePoints: 10, scoreIntervalMs: 0, trackingWindowMs: 1e9 });
    mem.enforceRetention(T0 + 100);
    expect(mem.all()).toHaveLength(5);
    expect(mem.all().map((r) => r.contractId)).toContain("c9");
  });
});

describe("Historical patterns & backtesting", () => {
  it("withholds hit rate below the minimum sample", () => {
    const s = summarizeOutcomes([rec("a", T0, [0.2, 0.5]), rec("b", T0, [0.2, 0.1])]);
    expect(s.sampleSize).toBe(2);
    expect(s.hitRatePct).toBeNull();
    expect(s.note).toContain("withheld");
    const many = Array.from({ length: MIN_SAMPLE_FOR_RATES }, (_, i) => rec(`r${i}`, T0 + i, i % 3 === 0 ? [0.2, 0.5] : [0.2, 0.19]));
    const s2 = summarizeOutcomes(many);
    expect(s2.hitRatePct).toBeCloseTo(33.33, 1);
  });
  it("groups precursors of big moves", () => {
    const p = precursorAnalysis([rec("a", T0, [0.1, 0.65], { early: 90 }), rec("b", T0, [0.1, 0.25], { early: 70 }), rec("c", T0, [0.2, 0.05])]);
    expect(p.find((x) => x.bucket === "≥500%")!.sampleSize).toBe(1);
    expect(p.find((x) => x.bucket === "≥100%")!.avgEarly).toBe(80);
    expect(p.find((x) => x.bucket.startsWith("Collapse"))!.sampleSize).toBe(1);
  });
  it("evaluates signals with past data only and outcomes with future data only (no look-ahead)", () => {
    const r1 = rec("x", T0, [0.2, 0.2, 0.2, 0.6, 0.7]);
    let peeked = false;
    const res = runBacktest([r1], (p, past) => {
      if (past.some((x) => x.t >= p.t)) peeked = true;
      return p.t === T0 + MIN; // signal at the 2nd point
    }, { horizonMs: 10 * MIN, winThresholdPct: 100 });
    expect(peeked).toBe(false);
    expect(res.totalSignals).toBe(1);
    expect(res.trades[0].entry).toBe(0.2);
    expect(res.trades[0].mfePct).toBeCloseTo(250, 5);
    // Changing prices BEFORE the signal must not change the entry; changing the future changes only the outcome.
    const r2 = rec("x", T0, [0.9, 0.2, 0.2, 0.6, 0.7]);
    const res2 = runBacktest([r2], (p) => p.t === T0 + MIN, { horizonMs: 10 * MIN });
    expect(res2.trades[0].entry).toBe(0.2);
    expect(res2.trades[0].mfePct).toBeCloseTo(res.trades[0].mfePct, 5);
    expect(res.hitRatePct).toBeNull();
  });
  it("respects the horizon and flags late signals", () => {
    const r = rec("y", T0, [0.1, 0.2, 0.25, 5.0], {}, 30 * MIN);
    const res = runBacktest([r], (p) => p.t === T0 + 30 * MIN, { horizonMs: 45 * MIN, lateIfAlreadyUpPct: 50 });
    expect(res.trades[0].mfePct).toBeCloseTo(25, 5); // 5.0 is beyond the horizon
    expect(res.lateSignals).toBe(1);
  });
});

describe("Adaptive calibration", () => {
  const keyToName = Object.fromEntries(Object.keys(DEFAULT_WHALE_WEIGHTS).map((k) => [k, k === "largeTradeSize" ? "Large Trade Size" : k === "volumeAnomaly" ? "Volume Anomaly" : k]));
  it("refuses small samples and logs the decision", () => {
    const out = calibrateWeights([rec("a", T0, [0.2, 0.5])], "whale", { ...DEFAULT_WHALE_WEIGHTS }, keyToName, { now: T0 });
    expect(out.weights).toEqual({ ...DEFAULT_WHALE_WEIGHTS });
    expect(out.log.accepted).toBe(false);
    expect(out.log.reason).toContain("Sample");
  });
  it("shifts weight toward predictive factors, keeps sum 100 and validates on a chronological holdout", () => {
    const records: MemoryRecord[] = [];
    for (let i = 0; i < 200; i++) {
      const win = i % 2 === 0;
      const r = rec(`r${i}`, T0 + i * MIN, win ? [0.2, 0.6] : [0.2, 0.15]);
      r.initial.whaleFactors = { "Large Trade Size": win ? 0.9 : 0.1, "Volume Anomaly": 0.5 };
      records.push(r);
    }
    const out = calibrateWeights(records, "whale", { ...DEFAULT_WHALE_WEIGHTS }, keyToName, { now: T0 });
    expect(Object.values(out.weights).reduce((a, b) => a + b, 0)).toBe(100);
    expect(out.log.accepted).toBe(true);
    expect(out.weights.largeTradeSize).toBeGreaterThan(DEFAULT_WHALE_WEIGHTS.largeTradeSize);
    expect(out.log.holdoutAucNew).toBeGreaterThanOrEqual(out.log.holdoutAucOld);
    expect(out.log.oldWeights).toEqual({ ...DEFAULT_WHALE_WEIGHTS });
  });
  it("computes rank AUC", () => {
    expect(rankAuc([3, 2, 1, 0], [true, true, false, false])).toBe(1);
    expect(rankAuc([1, 1], [true, false])).toBe(0.5);
  });
});

describe("Market context, integrated intelligence and trade setup", () => {
  it("classifies market regimes and modifiers", () => {
    expect(marketContext([]).regime).toBe("UNKNOWN");
    const on = marketContext([{ symbol: "SPY", changePct: 0.9, price: 600, source: "t", delayed: false }, { symbol: "QQQ", changePct: 1.1, price: 500, source: "t", delayed: false }, { symbol: "IWM", changePct: 0.6, price: 220, source: "t", delayed: false }]);
    expect(on.regime).toBe("RISK-ON");
    expect(on.putModifier).toBeLessThan(1);
    const turb = marketContext([{ symbol: "SPY", changePct: -0.4, price: 600, source: "t", delayed: true }, { symbol: "^VIX", changePct: 20, price: 31, source: "t", delayed: true }]);
    expect(turb.regime).toBe("TURBULENT");
    expect(turb.delayed).toBe(true);
  });
  it("produces integrated types and a setup only with real quotes; never invents a contract", () => {
    const h = new OptionsHunterEngine({ mode: "aggressive" });
    h.setFeedStatus({ provider: "t", mode: "live", connected: true, tradeLevel: true, quotes: true, greeks: true, lastEventAt: T0, latencyMs: 50 });
    const c = contract();
    for (let i = 0; i <= 120; i++) { const t = T0 + i * 30_000; h.ingestChain([chainRow(c, t, { dayVolume: 3 })], t); h.setUnderlying(underlying("XYZ", t)); }
    let t = T0 + 61 * MIN;
    for (let i = 0; i < 24; i++, t += 10_000) {
      const px = +(0.22 + i * 0.002).toFixed(3);
      h.ingestQuote(quote(c, t - 100, +(px - 0.02).toFixed(3), px));
      h.ingestTrade(trade(c, t, px, 250));
    }
    const row = h.evaluate(t).rows[0];
    const io = integrateOpportunity(row, { inMultiStrikeCluster: true });
    expect(io.types).toContain("MULTI-STRIKE WHALE");
    expect(io.primary).not.toBeNull();
    const { setup } = buildOptionsSetup(row);
    expect(setup).not.toBeNull();
    expect(setup!.entryZone[0]).toBeLessThanOrEqual(setup!.entryZone[1]);
    expect(setup!.targets.map((x) => x.gainPct)).toEqual([50, 100, 200]);
    expect(setup!.disclaimer).toContain("no order is placed");
    const noQuote = { ...row, metrics: { ...row.metrics, bid: null, ask: null } };
    expect(buildOptionsSetup(noQuote).setup).toBeNull();
  });
});
