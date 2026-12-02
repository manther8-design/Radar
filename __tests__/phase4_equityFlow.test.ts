import { validateQuote, QuoteCache } from "@/lib/marketdata/quotes";
import { classifyAgainstQuote, classifyTrade, TickRuleClassifier } from "@/lib/marketdata/tradeClassifier";
import { computeDataConfidence, dataModeFromSource } from "@/lib/marketdata/dataConfidence";
import { MultiWindowFlow } from "@/lib/marketdata/multiWindowFlow";
import { RelativeSizeTracker, LargeTradeClusterTracker } from "@/lib/marketdata/largeTrades";
import { EquityTradeFlowEngine, equityFlowScore } from "@/lib/engine/equityTradeFlow";

const q = (o: Partial<{ symbol: string; timestamp: number; bid: number; ask: number; bidSize: number; askSize: number }> = {}) => ({
  symbol: "AAPL", timestamp: 1_000, bid: 100, ask: 100.02, bidSize: 300, askSize: 200, source: "test", ...o,
});

describe("Phase 4.1 — quote validation", () => {
  it("accepts a fresh, tight quote", () => {
    const v = validateQuote(q(), 1_500);
    expect(v.valid).toBe(true);
    expect(v.usable).toBe(true);
    expect(v.mid).toBeCloseTo(100.01, 4);
  });
  it("detects crossed markets", () => {
    const v = validateQuote(q({ bid: 101, ask: 100 }), 1_000);
    expect(v.valid).toBe(false);
    expect(v.issues).toContain("crossed");
  });
  it("detects zero / invalid prices and bad sizes", () => {
    expect(validateQuote(q({ bid: 0 }), 1_000).issues).toContain("non-positive-bid");
    expect(validateQuote(q({ ask: NaN }), 1_000).issues).toContain("non-positive-ask");
    expect(validateQuote(q({ bidSize: -1 }), 1_000).issues).toContain("bad-size");
    expect(validateQuote(q({ symbol: "" }), 1_000).issues).toContain("missing-symbol");
  });
  it("flags stale quotes as unusable but structurally valid", () => {
    const v = validateQuote(q({ timestamp: 1_000 }), 10_000);
    expect(v.valid).toBe(true);
    expect(v.usable).toBe(false);
    expect(v.issues).toContain("stale");
  });
  it("flags wide spreads and locked markets as unusable", () => {
    expect(validateQuote(q({ bid: 10, ask: 11 }), 1_000).issues).toContain("wide-spread");
    const locked = validateQuote(q({ bid: 100, ask: 100 }), 1_000);
    expect(locked.issues).toContain("locked");
    expect(locked.usable).toBe(false);
  });
  it("rejects timestamps from the future", () => {
    expect(validateQuote(q({ timestamp: 99_000 }), 1_000).issues).toContain("future-timestamp");
  });
});

describe("Phase 4.1 — quote cache", () => {
  it("never overwrites a valid quote with an invalid one", () => {
    const cache = new QuoteCache();
    cache.update(q());
    cache.update(q({ timestamp: 1_100, bid: 0 }));
    expect(cache.latest("aapl")?.bid).toBe(100);
    expect(cache.getStats().rejected).toBe(1);
  });
  it("does not use a stale quote to classify a later trade", () => {
    const cache = new QuoteCache({ maxAgeMs: 2_000 });
    cache.update(q({ timestamp: 1_000 }));
    expect(cache.usableAt("AAPL", 2_000)).toBeDefined();
    expect(cache.usableAt("AAPL", 5_000)).toBeUndefined();
    expect(cache.getStats().staleLookups).toBe(1);
  });
  it("does not use a quote stamped after the trade (no look-ahead)", () => {
    const cache = new QuoteCache();
    cache.update(q({ timestamp: 9_000 }));
    expect(cache.usableAt("AAPL", 5_000)).toBeUndefined();
  });
  it("ignores out-of-order older quotes", () => {
    const cache = new QuoteCache();
    cache.update(q({ timestamp: 2_000, bid: 100.01 }));
    cache.update(q({ timestamp: 1_000, bid: 99.5 }));
    expect(cache.latest("AAPL")?.bid).toBe(100.01);
  });
});

describe("Phase 4.1 — trade classification", () => {
  const quote = { bid: 100, ask: 100.1 };
  it.each([
    [100.1, "buy", "at-ask"],
    [100.2, "buy", "above-ask"],
    [100.09, "buy", "near-ask"],
    [100, "sell", "at-bid"],
    [99.9, "sell", "below-bid"],
    [100.01, "sell", "near-bid"],
    [100.05, "neutral", "mid"],
    [100.07, "buy", "upper-half"],
  ])("price %p → %s (%s)", (price: unknown, side: unknown, location: unknown) => {
    const c = classifyAgainstQuote(price as number, quote);
    expect(c.side).toBe(side);
    expect(c.location).toBe(location);
    expect(c.method).toBe("quote");
  });
  it("falls back to tick rule and marks method + lower confidence", () => {
    const tick = new TickRuleClassifier();
    expect(classifyTrade(10, null, tick).method).toBe("unknown");
    const up = classifyTrade(10.1, null, tick);
    expect(up).toMatchObject({ side: "buy", method: "tick" });
    const zero = classifyTrade(10.1, null, tick);
    expect(zero.side).toBe("buy");
    expect(zero.confidence).toBeLessThan(up.confidence);
    expect(classifyTrade(10, null, tick).side).toBe("sell");
  });
  it("keeps tick state in sync when a quote classifies the print", () => {
    const tick = new TickRuleClassifier();
    classifyTrade(10, { bid: 9.99, ask: 10 }, tick); // buy via quote
    expect(classifyTrade(10, null, tick).side).toBe("buy"); // zero tick inherits buy
  });
});

describe("Phase 4.1 — data confidence", () => {
  const base = { mode: "live" as const, coverage: "consolidated" as const, quoteAgeMs: 200, tradeAgeMs: 500, classificationQuality: 0.9, sideCoverage: 0.95, spreadPct: 0.02, completeness: 1, latencyMs: 100 };
  it("scores high-quality live data highly", () => {
    const d = computeDataConfidence(base);
    expect(d.score).toBeGreaterThanOrEqual(85);
    expect(d.label).toBe("HIGH");
  });
  it("caps demo and missing data regardless of other factors", () => {
    expect(computeDataConfidence({ ...base, mode: "demo" }).score).toBeLessThanOrEqual(10);
    expect(computeDataConfidence({ ...base, mode: "none" })).toMatchObject({ score: 0, label: "NO LIVE DATA" });
  });
  it("does not raise confidence when quotes or side coverage are missing", () => {
    expect(computeDataConfidence({ ...base, quoteAgeMs: undefined }).score).toBeLessThanOrEqual(70);
    expect(computeDataConfidence({ ...base, sideCoverage: 0.3 }).score).toBeLessThanOrEqual(55);
    expect(computeDataConfidence({ ...base, coverage: "single-venue" }).score).toBeLessThanOrEqual(85);
  });
  it("derives data mode from source name", () => {
    expect(dataModeFromSource("demo-stocks")).toBe("demo");
    expect(dataModeFromSource("polygon-stocks")).toBe("live");
    expect(dataModeFromSource(undefined)).toBe("none");
  });
});

describe("Phase 4.2 — multi-window delta", () => {
  it("computes delta, imbalance and velocity per window and expires old buckets", () => {
    const f = new MultiWindowFlow([5, 15]);
    f.add(1_000, "buy", 100, 10);
    f.add(2_000, "sell", 40, 10);
    f.add(3_000, "neutral", 10, 10);
    const w5 = f.window(5, 3_000);
    expect(w5.delta).toBe(60);
    expect(w5.totalVolume).toBe(150);
    expect(w5.deltaVelocity).toBeCloseTo(12, 6);
    expect(w5.imbalance).toBeCloseTo(60 / 140, 6);
    // 6s later the 5s window has rolled past all three trades; 15s still holds them.
    expect(f.window(5, 9_000).totalVolume).toBe(0);
    expect(f.window(15, 9_000).totalVolume).toBe(150);
    expect(f.window(5, 9_000).prevDelta).toBe(60); // rolled into the previous 5s window
  });
  it("moves expiring buckets into the previous window (delta change / acceleration)", () => {
    const f = new MultiWindowFlow([5]);
    for (let s = 0; s < 5; s++) f.add(s * 1000, "buy", 10, 10);
    for (let s = 5; s < 10; s++) f.add(s * 1000, "buy", 30, 10);
    const w = f.window(5, 9_000);
    expect(w.delta).toBe(150);
    expect(w.prevDelta).toBe(50);
    expect(w.deltaChange).toBe(100);
    expect(w.deltaAcceleration).toBeGreaterThan(0);
  });
  it("matches a brute-force recomputation on a random tape", () => {
    const f = new MultiWindowFlow([5, 30]);
    const trades: Array<{ t: number; side: "buy" | "sell"; size: number }> = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let t = 0;
    for (let i = 0; i < 400; i++) {
      t += Math.floor(rnd() * 900);
      const tr = { t, side: (rnd() > 0.5 ? "buy" : "sell") as "buy" | "sell", size: 1 + Math.floor(rnd() * 100) };
      trades.push(tr);
      f.add(tr.t, tr.side, tr.size, 50);
    }
    const nowSec = Math.floor(t / 1000);
    for (const win of [5, 30]) {
      const inWin = trades.filter((x) => Math.floor(x.t / 1000) > nowSec - win);
      const inPrev = trades.filter((x) => Math.floor(x.t / 1000) > nowSec - 2 * win && Math.floor(x.t / 1000) <= nowSec - win);
      const d = (xs: typeof trades) => xs.reduce((s, x) => s + (x.side === "buy" ? x.size : -x.size), 0);
      const st = f.window(win);
      expect(st.delta).toBe(d(inWin));
      expect(st.prevDelta).toBe(d(inPrev));
      expect(st.trades).toBe(inWin.length);
    }
  });
});

describe("Phase 4.3 — relative large trades", () => {
  it("needs a warm baseline and judges size relative to the instrument", () => {
    const small = new RelativeSizeTracker({ minSamples: 20 });
    const big = new RelativeSizeTracker({ minSamples: 20 });
    expect(small.assess(10_000).isLarge).toBe(false); // cold
    for (let i = 0; i < 100; i++) { small.record(100 + (i % 10)); big.record(50_000 + (i % 10) * 1000); }
    expect(small.assess(5_000).isLarge).toBe(true);
    expect(big.assess(5_000).isLarge).toBe(false); // same print is small for a liquid name
    expect(small.assess(5_000).percentileRank).toBeGreaterThan(99);
  });
  it("does not flag a uniform tape", () => {
    const t = new RelativeSizeTracker({ minSamples: 10 });
    for (let i = 0; i < 50; i++) t.record(100);
    expect(t.assess(100).isLarge).toBe(false);
  });
  it("detects clusters and same-side repetition", () => {
    const c = new LargeTradeClusterTracker(30_000, 3);
    c.add({ timestamp: 1000, size: 1, price: 1, side: "buy" });
    c.add({ timestamp: 2000, size: 1, price: 1, side: "buy" });
    expect(c.state().isCluster).toBe(false);
    c.add({ timestamp: 2500, size: 1, price: 1, side: "buy" });
    expect(c.state()).toMatchObject({ isCluster: true, repeatedSameSide: "buy", fastestGapMs: 500 });
    expect(c.state(60_000).count).toBe(0);
  });
});

describe("Phase 4.2–4.5 — EquityTradeFlowEngine integration", () => {
  it("uses validated quotes from the QuoteCache and reports quote coverage", () => {
    const cache = new QuoteCache();
    const e = new EquityTradeFlowEngine({ quoteCache: cache });
    cache.update(q({ timestamp: 1_000, bid: 100, ask: 100.02 }));
    const s = e.ingest({ symbol: "AAPL", timestamp: 1_200, price: 100.02, size: 50, source: "polygon-stocks" });
    expect(s.buyVolume).toBe(50);
    expect(s.quoteClassifiedPct).toBe(100);
    // stale by 10s → falls back to tick
    const s2 = e.ingest({ symbol: "AAPL", timestamp: 12_000, price: 99.9, size: 20, source: "polygon-stocks" });
    expect(s2.tickClassifiedPct).toBeGreaterThan(0);
  });

  it("marks demo data and caps its confidence", () => {
    const e = new EquityTradeFlowEngine();
    const s = e.ingest({ symbol: "NVDA", timestamp: 1000, price: 10, size: 5, source: "demo-stocks" });
    expect(s.dataMode).toBe("demo");
    expect(s.dataConfidence.score).toBeLessThanOrEqual(10);
  });

  it("detects potential then confirmed accumulation only after persistence, with multiple factors", () => {
    const cache = new QuoteCache({ maxAgeMs: 5_000 });
    const e = new EquityTradeFlowEngine({ quoteCache: cache, coverage: "consolidated" });
    let t = 0;
    // 14 minutes of quiet balanced two-sided trade to build baselines.
    for (; t < 14 * 60_000; t += 1_000) {
      cache.update({ symbol: "XYZ", timestamp: t, bid: 50, ask: 50.02, bidSize: 500, askSize: 500, source: "t" });
      e.record({ symbol: "XYZ", timestamp: t, price: (t / 1000) % 2 ? 50.02 : 50, size: 100, source: "polygon-stocks" });
      if (t % 5_000 === 0) e.snapshot(t);
    }
    expect(e.snapshot(t).pressure.accumulation.state).toBe("NONE");
    // Then 3 minutes of persistent ask-side buying with strong bid support and flat price.
    const states: string[] = [];
    for (let i = 0; i < 180 * 2; i++, t += 500) {
      cache.update({ symbol: "XYZ", timestamp: t, bid: 50, ask: 50.02, bidSize: 2_000, askSize: 400, source: "t" });
      e.record({ symbol: "XYZ", timestamp: t, price: 50.02, size: i % 20 === 0 ? 3_000 : 300, source: "polygon-stocks" });
      if (t % 5_000 === 0) states.push(e.snapshot(t).pressure.accumulation.state);
    }
    const firstPotential = states.indexOf("POTENTIAL");
    const firstConfirmed = states.indexOf("CONFIRMED");
    expect(firstPotential).toBeGreaterThanOrEqual(0);
    expect(firstConfirmed).toBeGreaterThan(firstPotential);
    const snap = e.snapshot(t);
    expect(snap.pressure.accumulation.activeFactors).toBeGreaterThanOrEqual(5);
    expect(snap.pressure.distribution.state).toBe("NONE");
    expect(snap.volumeMultiple).toBeGreaterThan(1.5);
    expect(snap.largeCluster.buyCount).toBeGreaterThan(0);
    expect(equityFlowScore(snap)).toBeGreaterThan(40);
  });

  it("detects buy absorption: heavy selling that fails to move price", () => {
    const e = new EquityTradeFlowEngine();
    let t = 0;
    for (; t < 10 * 60_000; t += 1_000) {
      e.record({ symbol: "ABS", timestamp: t, price: 20 + ((t / 1000) % 3) * 0.01, size: 100, bid: 20, ask: 20.03, source: "polygon-stocks" });
      if (t % 5_000 === 0) e.snapshot(t);
    }
    let best = 0;
    for (let i = 0; i < 240; i++, t += 500) {
      e.record({ symbol: "ABS", timestamp: t, price: 20, size: 400, bid: 20, ask: 20.03, source: "polygon-stocks" }); // all at bid
      if (t % 5_000 === 0) best = Math.max(best, e.snapshot(t).pressure.buyAbsorption.score);
    }
    const s = e.snapshot(t);
    expect(best).toBeGreaterThan(50);
    expect(s.pressure.buyAbsorption.side).toBe("buy");
    expect(s.pressure.sellAbsorption.score).toBe(0);
  });

  it("flags a buy burst vs the baseline trade rate", () => {
    const e = new EquityTradeFlowEngine();
    let t = 0;
    for (; t < 5 * 60_000; t += 2_000) e.record({ symbol: "B", timestamp: t, price: 10, size: 10, bid: 9.99, ask: 10.01, source: "live" });
    for (let i = 0; i < 30; i++, t += 150) e.record({ symbol: "B", timestamp: t, price: 10.01, size: 10, bid: 9.99, ask: 10.01, source: "live" });
    expect(e.snapshot(t).burst).toBe("buy-burst");
  });
});
