import { appendPath, openPaperTrade, updatePaperTrade, paperStats, type PaperFeatures, type PaperTrade } from "@/lib/options/paperSim";
import { replay, tuneBucket, exitParamsFor, MIN_TUNE_TRADES } from "@/lib/options/tuning";
import { buildModel, learnedBlock, learnedAdjustment, BLOCK_MIN } from "@/lib/options/learning";
import { evaluateEntry, type UnderlyingTape } from "@/lib/options/entrySignal";

const F = (o: Partial<PaperFeatures> = {}): PaperFeatures => ({ conviction: 70, okCount: 5, dayType: "CHOP", session: "RTH", hour: "10", right: "call", underlying: "NVDA", dteBucket: "8-21", premiumBucket: "0.5-1", passed: ["money", "side"], buyShareEstimated: true, oiConfirmed: false, ...o });
const NOW = Date.UTC(2026, 11, 20);

describe("paths & shadow", () => {
  it("records a thinned path and keeps recording after exit", () => {
    let p = appendPath(undefined, 0, 0.5);
    p = appendPath(p, 1, 0.505); // <2 min and <3% → skipped
    p = appendPath(p, 3, 0.52);
    expect(p).toEqual([[0, 0.5], [3, 0.52]]);
    let t = openPaperTrade({ contractId: "c", label: "x", ask: 0.5, stop: 0.25, target: 1, expiration: "2026-12-31", now: 0, date: "2026-12-07", features: F() });
    t = updatePaperTrade(t, 1.05, 10 * 60_000, "2026-12-07", 11 * 60);
    expect(t.status).toBe("WIN");
    t = updatePaperTrade(t, 1.6, 30 * 60_000, "2026-12-07", 11 * 60);
    expect(t.status).toBe("WIN");
    expect(t.path!.at(-1)).toEqual([30, 1.6]);
  });
  it("time stop from tuning", () => {
    const t = openPaperTrade({ contractId: "c", label: "x", ask: 0.5, stop: 0.25, target: 1, expiration: "2026-12-31", now: 0, date: "2026-12-07", features: F(), maxHoldMin: 60 });
    expect(updatePaperTrade(t, 0.6, 61 * 60_000, "2026-12-07", 11 * 60).status).toBe("TIME");
  });
  it("board shadows are excluded from GO stats", () => {
    const g = { ...openPaperTrade({ contractId: "a", label: "a", ask: 1, stop: 0.5, target: 2, expiration: "2026-12-31", now: 0, date: "d", features: F() }), status: "WIN" as const, exit: 2, exitAt: 1 };
    const b = { ...openPaperTrade({ contractId: "b", label: "b", ask: 1, stop: 0.5, target: 2, expiration: "2026-12-31", now: 0, date: "d", features: F(), source: "board" }), status: "LOSS" as const, exit: 0.5, exitAt: 1 };
    expect(paperStats([g, b]).closed).toBe(1);
  });
});

describe("exit tuning", () => {
  it("replays stop / target / time stop on a path", () => {
    const path: Array<[number, number]> = [[0, 1], [10, 0.7], [20, 0.55], [60, 1.4], [200, 2.6]];
    expect(replay(path, 1, { stopFrac: 0.4, targetMult: 2, maxHoldMin: null })).toBeCloseTo(-45, 6); // stop at 0.55
    expect(replay(path, 1, { stopFrac: 0.5, targetMult: 2.5, maxHoldMin: null })).toBe(150);
    expect(replay(path, 1, { stopFrac: 0.5, targetMult: 3, maxHoldMin: 100 })).toBeCloseTo(40, 6);
  });
  it("suggests a wider stop when tight stops get shaken out before the target", () => {
    const shake = (i: number): PaperTrade => ({ ...openPaperTrade({ contractId: `c${i}`, label: "x", ask: 1, stop: 0.6, target: 2, expiration: "2026-12-31", now: 0, date: "d", features: F() }), status: "LOSS", exit: 0.55, exitAt: 1, path: [[0, 1], [5, 0.55], [30, 1.2], [90, 2.1]] });
    const trades = Array.from({ length: MIN_TUNE_TRADES }, (_, i) => shake(i));
    const r = tuneBucket("all", trades, { stopFrac: 0.4, targetMult: 2, maxHoldMin: null })!;
    expect(r.suggest).toBe(true);
    expect(r.best.params.stopFrac).toBeGreaterThanOrEqual(0.5);
    expect(r.best.expectancy).toBeGreaterThan(r.current.expectancy);
  });
  it("most specific applied bucket wins", () => {
    const applied = { all: { stopFrac: 0.5, targetMult: 2, maxHoldMin: null }, "dte:0-2": { stopFrac: 0.3, targetMult: 1.5, maxHoldMin: 60 } };
    expect(exitParamsFor(applied, "0-2", "<0.5", 1).stopFrac).toBe(0.3);
    expect(exitParamsFor(applied, "8-21", "<0.5", 10).stopFrac).toBe(0.5);
    expect(exitParamsFor({}, "0-2", "<0.5", 1).stopFrac).toBe(0.4);
  });
});

describe("deeper model", () => {
  const mk = (i: number, f: Partial<PaperFeatures>, win: boolean): PaperTrade => ({
    ...openPaperTrade({ contractId: `c${i}`, label: "x", ask: 1, stop: 0.5, target: 2, expiration: "2026-12-31", now: NOW - 86_400_000, date: `d${i}`, features: F(f) }), // distinct days = independent bets (v4.23)
    status: win ? "WIN" : "LOSS", exit: win ? 2 : 0.5, exitAt: NOW - 3_600_000,
  });
  const trades = [
    ...Array.from({ length: 20 }, (_, i) => mk(i, { right: "call", dayType: "TREND_DOWN", passed: ["money"] }, i < 2)),
    ...Array.from({ length: 30 }, (_, i) => mk(100 + i, { right: "put", dayType: "TREND_DOWN", passed: ["money", "side"] }, i < 24)),
  ];
  const m = buildModel(trades, NOW);
  it("weights analyst checks by how well they separate winners", () => {
    const side = m.checkWeights.find((c) => c.key === "side")!;
    expect(side.edge!).toBeGreaterThan(0.5);
  });
  it("blocks a consistently losing condition and explains it", () => {
    expect(m.blocks.length).toBeGreaterThan(0);
    const b = learnedBlock(m, { hour: "10", underlying: "NVDA", dayType: "TREND_DOWN", session: "RTH", right: "call", dteBucket: "8-21", premiumBucket: "0.5-1", oiConfirmed: false, passed: ["money"] });
    expect(b).not.toBeNull();
    expect(b!.n).toBeGreaterThanOrEqual(BLOCK_MIN);
    expect(learnedBlock(m, { hour: "10", underlying: "NVDA", dayType: "TREND_DOWN", session: "RTH", right: "put", dteBucket: "8-21", premiumBucket: "0.5-1", oiConfirmed: false, passed: ["money", "side"] })).toBeNull();
    const adj = learnedAdjustment(m, { hour: "10", underlying: "NVDA", dayType: "TREND_DOWN", session: "RTH", right: "put", dteBucket: "8-21", premiumBucket: "0.5-1", oiConfirmed: false, passed: ["money", "side"] });
    expect(adj.adjust).toBeGreaterThan(0);
  });
  it("old trades count less (recency)", () => {
    const old = trades.map((t) => ({ ...t, exitAt: NOW - 200 * 86_400_000 }));
    const recentWins = Array.from({ length: 30 }, (_, i) => mk(500 + i, { right: "call", dayType: "TREND_DOWN" }, true));
    const m2 = buildModel([...old, ...recentWins], NOW);
    expect(m2.baseWinRate).toBeGreaterThan(0.9);
  });
  it("entry signal uses learned exits and learned blocks", () => {
    const tape: UnderlyingTape = { price: 101, vwap: 100, hi15: 100.8, lo15: 100.2, dayHigh: 103, dayLow: 99, relVol15: 1.2, flowImb300: 0.3, at: 0 };
    const base = { right: "call" as const, ask: 0.52, bid: 0.48, mid: 0.5, entryMid: 0.5, plan: null, checks: [{ key: "money", title: "", status: "pass" as const, note: "", points: 20, max: 25 }], buyShare: 0.7, dte: 10, earningsInDays: null, marketModifier: 1 };
    const s = evaluateEntry({ ...base, exit: { stopFrac: 0.6, targetMult: 3 } }, tape, 12 * 60, 100, 0);
    expect(s.stop).toBe(0.2); expect(s.target).toBe(1.5);
    expect(evaluateEntry({ ...base, learnedBlock: "x" }, tape, 12 * 60, 100, 0).state).toBe("BLOCKED");
  });
});
