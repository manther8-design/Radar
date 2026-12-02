import { parseOcc, formatOcc, daysToExpiration } from "@/lib/options/occ";
import { ContractState, premiumValue, isValidMultiplier } from "@/lib/options/contractState";
import { computeContractMetrics } from "@/lib/options/metrics";
import {
  whaleScore, earlyScore, trapScore, contractQuality, accelerationScore, underlyingConfirmation, lotteryClass,
  assertWeightsSum100, DEFAULT_WHALE_WEIGHTS, DEFAULT_EARLY_WEIGHTS, whaleLabel,
} from "@/lib/options/scoring";
import { StateMachine, HUNTER_TRANSITIONS, ACTIVITY_TRANSITIONS, type HunterState } from "@/lib/options/lifecycle";
import { OptionsHunterEngine } from "@/lib/options/hunterEngine";
import { OptionsAlertEngine } from "@/lib/options/alertEngine";
import { priceBucket, configForMode, evaluateEligibility } from "@/lib/options/scanner";
import { multiStrikeFootprint, expirationClusters, isMonthlyExpiration } from "@/lib/options/footprint";
import { T0, MIN, contract, chainRow, quote, trade, underlying } from "./helpers/optionsFixtures";

const LIVE = { provider: "test", mode: "live" as const, connected: true, tradeLevel: true, quotes: true, greeks: true, lastEventAt: T0, latencyMs: 100 };

/**
 * Dormant contract observed for `minutes` with a tiny day volume and stable
 * quotes. `now` is 15 minutes after the last snapshot so test trades placed in
 * [now-15m, now] arrive after the snapshot quotes (as they would live).
 */
function dormantState(minutes = 60, c = contract()) {
  const s = new ContractState(c, T0);
  for (let i = 0; i <= minutes * 2; i++) {
    const t = T0 + i * 30_000;
    s.ingestChainRow(chainRow(c, t, { dayVolume: 3, bid: 0.18, ask: 0.22 }));
  }
  return { s, c, now: T0 + (minutes + 15) * MIN };
}

/** Repeated ask-side buying: `n` prints of `size` every `gapMs`, price drifting up slowly. */
function burst(s: ContractState, c = s.contract, start: number, n: number, size: number, gapMs = 3_000, px0 = 0.22, step = 0.002) {
  let t = start;
  for (let i = 0; i < n; i++, t += gapMs) {
    const px = +(px0 + i * step).toFixed(3);
    s.ingestQuote(quote(c, t - 200, +(px - 0.02).toFixed(3), px));
    s.ingestTrade(trade(c, t, px, size));
  }
  return t;
}

describe("OCC symbology", () => {
  it("parses and formats OCC symbols", () => {
    const c = parseOcc("O:AAPL251219C00200000")!;
    expect(c).toMatchObject({ underlying: "AAPL", right: "call", strike: 200, expiration: "2025-12-19", multiplier: 100 });
    expect(formatOcc("AAPL", "2025-12-19", "put", 192.5)).toBe("O:AAPL251219P00192500");
    expect(parseOcc("garbage")).toBeNull();
    expect(parseOcc("O:AAPL251319C00200000")).toBeNull();
  });
  it("computes DTE", () => {
    expect(daysToExpiration("2026-03-05", T0)).toBeCloseTo(3.25, 2);
  });
});

describe("Premium flow", () => {
  it("uses the contract multiplier and rejects invalid multipliers", () => {
    expect(premiumValue(10, 0.25, 100)).toBe(250);
    expect(premiumValue(10, 0.25, 10)).toBe(25);
    expect(() => premiumValue(10, 0.25, 0)).toThrow("Invalid contract multiplier");
    expect(isValidMultiplier(NaN)).toBe(false);
    expect(() => new ContractState({ ...contract(), multiplier: -1 }, T0)).toThrow("Invalid contract multiplier");
  });
  it("increasing premium flow shows positive acceleration; decreasing shows negative", () => {
    const { s, now } = dormantState(30);
    burst(s, s.contract, now - 110_000, 5, 20, 10_000); // prior minute: 5 × 20
    burst(s, s.contract, now - 50_000, 10, 60, 5_000);  // last minute: 10 × 60
    const up = computeContractMetrics(s, now, null);
    expect(up.premiumFlow.acceleration).toBeGreaterThan(0);
    expect(up.premiumFlow.total15m).toBeGreaterThan(0);
    const later = computeContractMetrics(s, now + 60_000, null);
    expect(later.premiumFlow.acceleration).toBeLessThan(0);
  });
  it("zero volume yields zero premium flow and no anomaly", () => {
    const { s, now } = dormantState(30);
    const m = computeContractMetrics(s, now, null);
    expect(m.premiumFlow.total15m).toBe(0);
    expect(m.premiumFlow.anomaly).toBe(0);
    expect(m.isUnusual).toBe(false);
  });
});

describe("Whale trade detector", () => {
  it("does not flag small trades as whale activity", () => {
    const { s, now } = dormantState(60);
    burst(s, s.contract, now - 5 * MIN, 30, 2, 8_000);
    const m = computeContractMetrics(s, now, null);
    expect(m.largeTrades15m).toBe(0);
    expect(m.whaleEvents).not.toContain("REPEATED_LARGE_PRINTS");
  });
  it("detects a large print relative to the contract and caps an isolated print", () => {
    const { s, now } = dormantState(60);
    burst(s, s.contract, now - 14 * MIN, 20, 3, 20_000);
    s.ingestQuote(quote(s.contract, now - 60_500, 0.2, 0.22));
    s.ingestTrade(trade(s.contract, now - 60_000, 0.22, 400));
    const m = computeContractMetrics(s, now, underlying("XYZ", now));
    expect(m.largeTrades15m).toBe(1);
    expect(m.whaleEvents).toContain("SINGLE_LARGE_PRINT");
    const w = whaleScore(m, "call");
    expect(w.score).toBeLessThanOrEqual(64);
    expect(w.caps.join(" ")).toContain("isolated");
    const trap = trapScore(m, "call", underlyingConfirmation(m, "call"));
    expect(trap.triggers).toContain("Isolated Large Print");
  });
  it("scores repeated large ask-side prints much higher than an isolated print", () => {
    const { s, now } = dormantState(60);
    burst(s, s.contract, now - 14 * MIN, 20, 3, 20_000);
    burst(s, s.contract, now - 4 * MIN, 8, 300, 20_000);
    const m = computeContractMetrics(s, now, underlying("XYZ", now));
    expect(m.largeTrades15m).toBeGreaterThanOrEqual(4);
    expect(m.whaleEvents).toContain("REPEATED_LARGE_PRINTS");
    expect(m.askSideShare15m!).toBeGreaterThan(0.8);
    const w = whaleScore(m, "call");
    expect(w.score).toBeGreaterThan(70);
    expect(whaleLabel(w.score)).not.toBe("No Signal");
  });
  it("rejects invalid timestamps and duplicate prints", () => {
    const { s } = dormantState(5);
    expect(s.ingestTrade({ ...trade(s.contract, NaN, 0.2, 10) }).reason).toBe("invalid");
    expect(s.ingestTrade({ ...trade(s.contract, T0 + 1000, 0, 10) }).reason).toBe("invalid");
    const tr = trade(s.contract, T0 + 2000, 0.2, 10);
    expect(s.ingestTrade(tr).accepted).toBe(true);
    expect(s.ingestTrade(tr).reason).toBe("duplicate");
    expect(s.stats).toMatchObject({ trades: 1, duplicates: 1, invalid: 2 });
  });
});

describe("Microburst detector", () => {
  it("detects sudden volume and trade count against the contract's own benchmark", () => {
    const { s, now } = dormantState(60);
    burst(s, s.contract, now - 40_000, 12, 40, 3_000);
    const m = computeContractMetrics(s, now, null);
    expect(m.microburst.isBurst).toBe(true);
    expect(m.microburst.volumeSpike).toBeGreaterThan(10);
    expect(m.microburst.tradeSpike).toBeGreaterThan(3);
  });
  it("reports no burst for steady activity", () => {
    const c = contract();
    const s = new ContractState(c, T0);
    let t = T0;
    for (let i = 0; i < 240; i++, t += 15_000) {
      s.ingestQuote(quote(c, t - 100, 0.2, 0.22));
      s.ingestTrade(trade(c, t, i % 2 ? 0.22 : 0.2, 10));
    }
    const m = computeContractMetrics(s, t, null);
    expect(m.microburst.isBurst).toBe(false);
    expect(m.isUnusual).toBe(false);
  });
  it("flags a burst with no price movement and reports ~0% price acceleration", () => {
    const { s, now } = dormantState(60);
    burst(s, s.contract, now - 30_000, 10, 50, 3_000, 0.2, 0); // prints at the prior mid
    const m = computeContractMetrics(s, now, null);
    expect(m.microburst.isBurst).toBe(true);
    expect(Math.abs(m.microburst.priceAccelerationPct)).toBeLessThan(0.5);
    expect(trapScore(m, "call", underlyingConfirmation(m, "call")).triggers).toContain("Volume Without Price Confirmation");
  });
});

describe("Dormant contract awakening (via hunter engine)", () => {
  function hunterWithDormant() {
    const h = new OptionsHunterEngine({ mode: "balanced" });
    h.setFeedStatus(LIVE);
    const c = contract();
    for (let i = 0; i <= 120; i++) {
      const t = T0 + i * 30_000;
      h.ingestChain([chainRow(c, t, { dayVolume: 3, bid: 0.18, ask: 0.22 })], t);
      h.setUnderlying(underlying("XYZ", t));
      if (i % 4 === 0) h.evaluate(t);
    }
    return { h, c, now: T0 + 60 * MIN };
  }
  it("classifies a quiet contract as DORMANT", () => {
    const { h, now } = hunterWithDormant();
    const r = h.evaluate(now).rows[0];
    expect(r.phase).toBe("DORMANT");
    expect(r.metrics.isDormantBaseline).toBe(true);
    expect(r.lifecycle === "DISCOVERED" || r.lifecycle === "WATCHING").toBe(true);
  });
  it("detects awakening, then promotes through the lifecycle one allowed step at a time", () => {
    const { h, c, now } = hunterWithDormant();
    let t = now;
    const phases: string[] = [], states: HunterState[] = [];
    for (let k = 0; k < 8; k++) {
      for (let i = 0; i < 6; i++, t += 5_000) {
        const px = +(0.22 + (k * 6 + i) * 0.001).toFixed(3);
        h.ingestQuote(quote(c, t - 100, +(px - 0.02).toFixed(3), px));
        h.ingestTrade(trade(c, t, px, k < 2 ? 40 : 250));
      }
      const r = h.evaluate(t).rows[0];
      phases.push(r.phase);
      states.push(r.lifecycle);
    }
    expect(phases).toContain("AWAKENING");
    const r = h.evaluate(t).rows[0];
    expect(r.early.score).toBeGreaterThan(55);
    expect(r.whale.score).toBeGreaterThan(55);
    // Every recorded transition must be an allowed edge.
    // (StateMachine throws on illegal edges, so reaching here implies validity.)
    expect(states.indexOf("WATCHING")).toBeLessThan(Math.max(states.lastIndexOf("EARLY WHALE"), states.lastIndexOf("ACCELERATING"), states.lastIndexOf("CONFIRMED")));
  });
  it("returns a false awakening to DORMANT once activity fades", () => {
    const { h, c, now } = hunterWithDormant();
    let t = now;
    for (let i = 0; i < 6; i++, t += 4_000) {
      h.ingestQuote(quote(c, t - 100, 0.2, 0.22));
      h.ingestTrade(trade(c, t, 0.22, 30));
    }
    const woke = h.evaluate(t).rows[0];
    expect(woke.phase).toBe("AWAKENING");
    let r = woke;
    for (let i = 0; i < 40; i++) {
      t += 30_000;
      h.ingestChain([chainRow(c, t, { dayVolume: 183, bid: 0.18, ask: 0.22 })], t);
      r = h.evaluate(t).rows[0];
    }
    expect(r.phase).toBe("DORMANT");
  });
});

describe("Trap detector", () => {
  const base = () => {
    const { s, now } = dormantState(60);
    burst(s, s.contract, now - 4 * MIN, 8, 300, 20_000);
    return { s, now };
  };
  it("flags wide spread and no bid", () => {
    const { s, now } = base();
    s.ingestQuote(quote(s.contract, now - 100, 0, 0.3));
    const m = computeContractMetrics(s, now, underlying("XYZ", now));
    const t = trapScore(m, "call", underlyingConfirmation(m, "call"));
    expect(t.triggers).toEqual(expect.arrayContaining(["Wide Spread", "No Bid"]));
    expect(lotteryClass(m, underlyingConfirmation(m, "call")).factors).toContain("No Bid");
  });
  it("flags extreme OTM", () => {
    const { s, now } = base();
    const m = computeContractMetrics(s, now, underlying("XYZ", now, { price: 15 }));
    expect(m.otmPct!).toBeGreaterThan(25);
    expect(trapScore(m, "call", underlyingConfirmation(m, "call")).triggers).toContain("Far OTM");
  });
  it("flags whale activity without underlying confirmation", () => {
    const { s, now } = base();
    const m = computeContractMetrics(s, now, null);
    const uc = underlyingConfirmation(m, "call");
    expect(uc.available).toBe(false);
    expect(trapScore(m, "call", uc).triggers).toContain("Whale Activity Without Underlying Confirmation");
  });
});

describe("Early score", () => {
  const scenario = (opts: { priceStep?: number; uctx?: Parameters<typeof underlying>[2] | null; lateMinutes?: number } = {}) => {
    const { s, now } = dormantState(60);
    const start = now - 4 * MIN - (opts.lateMinutes ?? 0) * MIN;
    s.markUnusual(start);
    burst(s, s.contract, start, 8, 300, 20_000, 0.22, opts.priceStep ?? 0.002);
    const end = now + (opts.lateMinutes ? 0 : 0);
    const u = opts.uctx === null ? null : underlying("XYZ", end, opts.uctx ?? {});
    const m = computeContractMetrics(s, end, u);
    const uc = underlyingConfirmation(m, "call");
    const accel = accelerationScore(m);
    return { m, uc, accel, e: earlyScore(m, "call", { passedAwakening: true, exhaustion: false, uc, accel }) };
  };
  it("scores early activity high", () => {
    const { e } = scenario();
    expect(e.score).toBeGreaterThanOrEqual(65);
  });
  it("caps a contract whose price already exploded", () => {
    const { e, m } = scenario({ priceStep: 0.06 });
    expect(m.priceChangeSinceUnusualPct!).toBeGreaterThan(100);
    expect(e.score).toBeLessThanOrEqual(35);
    expect(e.caps.join(" ")).toContain("already exploded");
  });
  it("lowers the score for late activity", () => {
    const early = scenario().e.score;
    const { s, now } = dormantState(60);
    s.markUnusual(now - 100 * MIN);
    burst(s, s.contract, now - 4 * MIN, 8, 300, 20_000);
    const m = computeContractMetrics(s, now, underlying("XYZ", now));
    const uc = underlyingConfirmation(m, "call");
    const late = earlyScore(m, "call", { passedAwakening: false, exhaustion: false, uc, accel: accelerationScore(m) }).score;
    expect(late).toBeLessThan(early);
  });
  it("strong activity but weak underlying scores lower than with confirmation", () => {
    const strong = scenario().e.score;
    const weak = scenario({ uctx: { changePct: -1.5, relativeVolume: 0.8, flowImb: -0.3, resistance: 30 } }).e.score;
    expect(weak).toBeLessThan(strong - 5);
  });
  it("poor data cannot produce a high whale score (snapshot-only cap)", () => {
    const c = contract();
    const s = new ContractState(c, T0);
    for (let i = 0; i <= 120; i++) s.ingestChainRow(chainRow(c, T0 + i * 30_000, { dayVolume: 3 + (i > 110 ? (i - 110) * 400 : 0) }));
    const now = T0 + 60 * MIN;
    const m = computeContractMetrics(s, now, underlying("XYZ", now));
    expect(m.tradeLevel).toBe(false);
    expect(m.isUnusual).toBe(true);
    const w = whaleScore(m, "call");
    expect(w.score).toBeLessThanOrEqual(60);
    expect(w.factors.find((f) => f.name === "Large Trade Size")!.available).toBe(false);
  });
});

describe("Weights, quality, lifecycle, scanner", () => {
  it("validates weight sums to 100", () => {
    expect(() => assertWeightsSum100(DEFAULT_WHALE_WEIGHTS)).not.toThrow();
    expect(() => assertWeightsSum100(DEFAULT_EARLY_WEIGHTS)).not.toThrow();
    expect(() => assertWeightsSum100({ ...DEFAULT_WHALE_WEIGHTS, ivBehavior: 6 })).toThrow("sum to 101");
    const h = new OptionsHunterEngine();
    expect(() => h.setWeights({ ...DEFAULT_WHALE_WEIGHTS, largeTradeSize: 0 })).toThrow();
  });
  it("keeps contract quality separate from whale strength", () => {
    const { s, now } = dormantState(60);
    burst(s, s.contract, now - 4 * MIN, 8, 300, 20_000);
    s.ingestQuote(quote(s.contract, now - 100, 0, 0.4));
    const m = computeContractMetrics(s, now, underlying("XYZ", now));
    const whale = whaleScore(m, "call").score, quality = contractQuality(m).score;
    expect(whale).toBeGreaterThan(40);
    expect(quality).toBeLessThan(60);
    expect(quality).toBeLessThan(whale); // strong activity, poor contract — reported separately
  });
  it("forbids illegal lifecycle transitions and records timestamps", () => {
    const sm = new StateMachine(HUNTER_TRANSITIONS, "DISCOVERED" as HunterState, 0);
    expect(() => sm.transition("EXPLOSION", 1, "x")).toThrow("Illegal transition");
    sm.stepToward("CONFIRMED", 10, "test");
    expect(sm.state).toBe("WATCHING");
    sm.stepToward("CONFIRMED", 20, "test");
    sm.stepToward("CONFIRMED", 30, "test");
    expect(sm.state).toBe("CONFIRMED");
    expect(sm.history.map((h) => h.at)).toEqual([10, 20, 30]);
    const ph = new StateMachine(ACTIVITY_TRANSITIONS, "DORMANT" as const, 0);
    expect(ph.canTransition("EXPLOSION")).toBe(false);
  });
  it("buckets prices and applies sensitivity modes", () => {
    expect(priceBucket(0.05)).toBe("0.01-0.09");
    expect(priceBucket(0.25)).toBe("0.20-0.30");
    expect(priceBucket(0.3)).toBe("0.20-0.30");
    expect(priceBucket(1.5)).toBe("1.00+");
    expect(priceBucket(null)).toBeNull();
    const cons = configForMode("conservative");
    const aggr = configForMode("aggressive");
    const x = { right: "call" as const, premium: 0.2, dte: 10, dayVolume: 500, openInterest: 1000, spreadPct: 30, hasBid: true, delta: 0.2, iv: 0.8, whale: 70, early: 70, quality: 50, trapLevel: "Moderate Trap Risk" as const, lottery: "SPECULATIVE" as const, underlyingConfirmed: true };
    expect(evaluateEligibility(x, cons).eligible).toBe(false);
    const a = evaluateEligibility(x, aggr);
    expect(a.eligible).toBe(true);
    expect(a.warnings).toContain("SPECULATIVE");
  });
});

describe("Footprint & expiration clusters", () => {
  const fp = (strike: number, vol: number, prior: number, exp = "2026-03-20", ratio = 5) => ({ id: `${strike}${exp}`, underlying: "XYZ", right: "call" as const, strike, expiration: exp, recentVolume: vol, priorVolume: prior, premium: 0.2, whale: vol > 3000 ? 70 : 20, volumeRatio: ratio });
  it("finds strike concentration, adjacent clusters and upward rotation", () => {
    const f = multiStrikeFootprint([fp(20, 500, 900, undefined, 1), fp(22, 1800, 600), fp(25, 8500, 300), fp(27, 4200, 100), fp(30, 1100, 50, undefined, 1)])[0];
    expect(f.concentrationStrike).toBe(25);
    expect(f.patterns).toContain("Strike Concentration");
    expect(f.adjacentCluster).toEqual([22, 25, 27]);
    expect(f.patterns.some((p) => p.includes("Shift Up"))).toBe(true);
  });
  it("detects concentrated and multiple expiration clusters", () => {
    expect(isMonthlyExpiration("2026-03-20")).toBe(true);
    expect(isMonthlyExpiration("2026-03-13")).toBe(false);
    const e = expirationClusters([fp(25, 5000, 100, "2026-03-13"), fp(25, 900, 100, "2026-03-20"), fp(27, 300, 50, "2026-04-17", 1)])[0];
    expect(e.concentratedExpiration).toBe("2026-03-13");
    expect(e.patterns).toEqual(expect.arrayContaining(["Concentrated Expiration Activity", "Multiple Expiration Clusters", "Same Strike Different Expiration"]));
  });
});

describe("Alert engine", () => {
  it("does not spam: cooldown, dedup and per-minute limits; escalates on material change", () => {
    const h = new OptionsHunterEngine({ mode: "aggressive" });
    h.setFeedStatus(LIVE);
    const c = contract();
    for (let i = 0; i <= 120; i++) {
      const t = T0 + i * 30_000;
      h.ingestChain([chainRow(c, t, { dayVolume: 3 })], t);
      h.setUnderlying(underlying("XYZ", t));
      if (i % 4 === 0) h.evaluate(t);
    }
    const alerts = new OptionsAlertEngine({ cooldownMs: 5 * MIN, maxPerMinute: 2 });
    let t = T0 + 60 * MIN;
    const emitted: string[] = [];
    for (let k = 0; k < 20; k++) {
      for (let i = 0; i < 3; i++, t += 1_000) {
        h.ingestQuote(quote(c, t - 100, 0.2, 0.22));
        h.ingestTrade(trade(c, t, 0.22, 250));
      }
      const snap = h.evaluate(t);
      emitted.push(...alerts.process(snap.rows, h.getConfig(), t, "test").map((a) => a.type));
    }
    // 20 evaluations over ~60s → at most 2 per minute for this contract.
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.length).toBeLessThanOrEqual(4);
    expect(new Set(emitted).size).toBe(emitted.length); // no duplicate types inside cooldown
  });
  it("never alerts on demo data", () => {
    const h = new OptionsHunterEngine({ mode: "ultra-early" });
    h.setFeedStatus({ ...LIVE, mode: "demo" });
    const c = contract();
    h.ingestChain([chainRow(c, T0, { dayVolume: 3 })], T0);
    for (let i = 0; i < 20; i++) h.ingestTrade(trade(c, T0 + i * 1000, 0.22, 500));
    const snap = h.evaluate(T0 + 25_000);
    expect(snap.rows[0].dataConfidence.label).toBe("DEMO");
    expect(new OptionsAlertEngine().process(snap.rows, h.getConfig(), T0 + 25_000, "demo")).toHaveLength(0);
  });
  it("reports NO LIVE DATA when no feed is connected", () => {
    const h = new OptionsHunterEngine();
    const snap = h.evaluate(T0);
    expect(snap.noLiveData).toBe(true);
    expect(snap.rows).toHaveLength(0);
  });
});

describe("Alert engine global budget", () => {
  it("caps alerts across many contracts per minute", () => {
    const h = new OptionsHunterEngine({ mode: "ultra-early" });
    h.setFeedStatus({ provider: "t", mode: "live", connected: true, tradeLevel: true, quotes: true, greeks: true, lastEventAt: T0, latencyMs: 50 });
    const ids = Array.from({ length: 30 }, (_, i) => contract(`O:XYZ260320C000${String(20 + i).padStart(2, "0")}000`));
    for (let i = 0; i <= 120; i++) { const t = T0 + i * 30_000; h.ingestChain(ids.map((c) => chainRow(c, t, { dayVolume: 3 })), t); h.setUnderlying(underlying("XYZ", t)); }
    let t = T0 + 61 * MIN;
    for (const c of ids) for (let i = 0; i < 6; i++) { h.ingestQuote(quote(c, t + i * 1000 - 100, 0.2, 0.22)); h.ingestTrade(trade(c, t + i * 1000, 0.22, 300)); }
    t += 10_000;
    const out = new OptionsAlertEngine({ maxGlobalPerMinute: 5 }).process(h.evaluate(t).rows, h.getConfig(), t, "test");
    expect(out.length).toBeLessThanOrEqual(5);
  });
});

describe("Delayed trade feed (indicative / 15-min lag)", () => {
  it("evaluates trade-level contracts at the data clock so delayed prints count", () => {
    const LAG = 15 * MIN;
    const mk = (lag: number) => {
      const h = new OptionsHunterEngine({ mode: "aggressive" });
      h.setFeedStatus({ provider: "t", mode: "delayed", connected: true, tradeLevel: true, quotes: true, greeks: true, lastEventAt: T0, latencyMs: 50, tradeLagMs: lag });
      const c = contract();
      // 90 minutes of current snapshots (quiet contract)
      for (let i = 0; i <= 180; i++) { const t = T0 + i * 30_000; h.ingestChain([chainRow(c, t, { dayVolume: 3 })], t); h.setUnderlying(underlying("XYZ", t)); }
      const now = T0 + 90 * MIN;
      // Burst that happened 18–16 minutes ago, delivered late (as the free feed does)
      for (let i = 0; i < 10; i++) h.ingestTrade(trade(c, now - 18 * MIN + i * 10_000, +(0.22 + i * 0.002).toFixed(3), 300));
      return h.evaluate(now).rows[0];
    };
    const fixed = mk(LAG), naive = mk(0);
    expect(fixed.metrics.windows[300].volume).toBeGreaterThan(0);
    expect(fixed.metrics.largeTrades15m + fixed.metrics.windows[900].trades).toBeGreaterThan(5);
    expect(naive.metrics.windows[300].volume).toBe(0); // the bug this fixes
    expect(fixed.metrics.priceChange15mPct).not.toBeNull();
  });
  it("does not double count snapshot volume once real prints arrive", () => {
    const c = contract();
    const s = new ContractState(c, T0);
    s.ingestChainRow(chainRow(c, T0, { dayVolume: 0 }));
    s.ingestChainRow(chainRow(c, T0 + 60_000, { dayVolume: 100 })); // snapshot delta of 100 at T0+1m
    s.ingestTrade(trade(c, T0 + 30_000, 0.22, 100)); // the same 100 contracts, delivered as a print
    expect(s.window(300, T0 + 120_000).volume).toBe(100);
  });
});
