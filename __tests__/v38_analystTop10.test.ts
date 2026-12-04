import { bsPrice, impliedVol, computeGreeks, expectedMovePct } from "@/lib/options/greeks";
import { estimateSnapshotSide } from "@/lib/options/contractState";
import { analyzeContract, analyzeAll, breakevenMove, type AnalystView } from "@/lib/options/analyst";
import { updateTopBoard, emptyBoard, TOP_N } from "@/lib/options/topBoard";
import type { HunterRow } from "@/lib/options/hunterEngine";
import type { OptionChainRow } from "@/lib/options/types";

describe("greeks", () => {
  it("round-trips implied volatility", () => {
    const p = bsPrice("call", 100, 105, 20 / 365, 0.4);
    expect(impliedVol("call", p, 100, 105, 20 / 365)).toBeCloseTo(0.4, 3);
    const g = computeGreeks("put", bsPrice("put", 100, 95, 10 / 365, 0.5), 100, 95, 10 / 365)!;
    expect(g.delta).toBeLessThan(0); expect(g.delta).toBeGreaterThan(-0.5);
    expect(g.theta).toBeLessThan(0); expect(g.gamma).toBeGreaterThan(0);
    expect(impliedVol("call", 150, 100, 90, 5 / 365)).toBeNull(); // above any model price → null, not a guess
    expect(impliedVol("put", 0.5, 100, 110, 5 / 365)).toBeNull(); // below intrinsic → null
    expect(expectedMovePct(0.365, 365)).toBeCloseTo(0.365, 6);
  });
});

describe("snapshot side estimate", () => {
  const row = (price: number, ts: number): OptionChainRow => ({
    contract: { id: "O:X261218C00010000", underlying: "X", right: "call", strike: 10, expiration: "2026-12-18", multiplier: 100 },
    timestamp: ts, dayVolume: 100, openInterest: 10, impliedVolatility: null, greeks: { delta: null, gamma: null, theta: null, vega: null },
    lastTrade: { price, size: 0, timestamp: ts }, quote: { contractId: "x", timestamp: ts, bid: 0.10, ask: 0.14, bidSize: 1, askSize: 1, source: "t" },
    underlyingPrice: 9, source: "t",
  });
  it("classifies by position inside the spread, only for new prints", () => {
    expect(estimateSnapshotSide(row(0.14, 2), 1)).toBe("buy");
    expect(estimateSnapshotSide(row(0.10, 2), 1)).toBe("sell");
    expect(estimateSnapshotSide(row(0.12, 2), 1)).toBe("neutral");
    expect(estimateSnapshotSide(row(0.14, 1), 1)).toBe("unknown"); // same print as before
  });
});

function fakeRow(o: { id: string; und?: string; right?: "call" | "put"; strike: number; volOi: number; vr: number; buy: number; sell: number; spread: number; mid: number; S: number; iv: number | null; delta: number | null; dte?: number; trap?: number; phase?: string; conf?: number; flow15?: number }): HunterRow {
  const und = o.und ?? "AAPL";
  const right = o.right ?? "call";
  return {
    contract: { id: o.id, underlying: und, right, strike: o.strike, expiration: "2026-12-18", multiplier: 100 },
    metrics: {
      now: 1, dte: o.dte ?? 14, premium: o.mid, bid: o.mid * (1 - o.spread / 200), ask: o.mid * (1 + o.spread / 200), mid: o.mid, spreadPct: o.spread, hasBid: true,
      dayVolume: 1000, openInterest: Math.round(1000 / Math.max(o.volOi, 0.01)), volOi: o.volOi, iv: o.iv, delta: o.delta, gamma: null, theta: o.iv ? -o.mid * 0.05 : null, vega: null,
      underlyingPrice: o.S, tradeLevel: false, askSideShare15m: null, volumeRatio15m: o.vr,
      windows: { 900: { buyVolume: o.buy, sellVolume: o.sell } },
      premiumFlow: { total15m: o.flow15 ?? 5000, anomaly: o.vr },
      priceChangeSinceUnusualPct: 10, underlying: { changePct: 1.2, mtf: { bias: right === "call" ? "BULLISH" : "BEARISH", alignmentScore: 75 }, flow: null, earningsAt: null },
    },
    quality: { score: 70 }, trap: { score: o.trap ?? 5, level: "Low Trap Risk", triggers: [] },
    confirmation: { available: true, score: o.conf ?? 70, level: "Strong Confirmation", reasons: [] },
    dataConfidence: { score: 80 }, phase: o.phase ?? "AWAKENING", lifecycle: "EARLY WHALE",
  } as unknown as HunterRow;
}

describe("analyst", () => {
  it("breakeven math", () => {
    const b = breakevenMove("call", 105, 1, 100);
    expect(b.breakeven).toBe(106); expect(b.requiredMovePct).toBeCloseTo(0.06, 6);
  });

  it("rates new, bought, confirmed, reachable flow as READY and explains it", () => {
    const v = analyzeContract(fakeRow({ id: "A", strike: 102, volOi: 4, vr: 6, buy: 800, sell: 100, spread: 5, mid: 1.2, S: 100, iv: 0.45, delta: 0.3 }));
    expect(v.verdict).toBe("READY");
    expect(v.conviction).toBeGreaterThanOrEqual(70);
    expect(v.checks).toHaveLength(6);
    expect(v.thesis).toContain("مال جديد");
    expect(v.plan!.breakeven).toBeCloseTo(103.2, 2);
    expect(v.buyShareEstimated).toBe(true);
  });

  it("avoids illiquid / far-away / trap contracts", () => {
    expect(analyzeContract(fakeRow({ id: "B", strike: 102, volOi: 4, vr: 6, buy: 800, sell: 100, spread: 40, mid: 1.2, S: 100, iv: 0.45, delta: 0.3 })).verdict).toBe("AVOID");
    expect(analyzeContract(fakeRow({ id: "C", strike: 140, volOi: 4, vr: 6, buy: 800, sell: 100, spread: 5, mid: 0.05, S: 100, iv: 0.3, delta: 0.01 })).verdict).toBe("AVOID");
    const trap = analyzeContract(fakeRow({ id: "D", strike: 102, volOi: 4, vr: 6, buy: 800, sell: 100, spread: 5, mid: 1.2, S: 100, iv: 0.45, delta: 0.3, trap: 60 }));
    expect(trap.verdict).toBe("AVOID"); expect(trap.risks[0]).toContain("فخ");
  });

  it("explains why the best strike beat its siblings", () => {
    const views = analyzeAll([
      fakeRow({ id: "BEST", strike: 102, volOi: 4, vr: 6, buy: 800, sell: 100, spread: 5, mid: 1.2, S: 100, iv: 0.45, delta: 0.3 }),
      fakeRow({ id: "WIDE", strike: 104, volOi: 1, vr: 2, buy: 300, sell: 300, spread: 20, mid: 0.6, S: 100, iv: 0.45, delta: 0.2 }),
    ]);
    const best = views.find((v) => v.contractId === "BEST")!;
    expect(views[0].contractId).toBe("BEST");
    expect(best.whyThis.join(" ")).toContain("فضّلته على");
  });
});

const view = (id: string, und: string, conviction: number, mid = 1): AnalystView => ({
  contractId: id, underlying: und, right: "call", strike: 10, expiration: "2026-12-18", dte: 10, label: `${und} ${id}`,
  conviction, verdict: conviction >= 70 ? "READY" : "WATCH", thesis: "t", checks: [], whyThis: [], risks: [], plan: null,
  mid, premium: mid, underlyingPrice: 10, delta: 0.3, iv: 0.4, buyShare: 0.7, buyShareEstimated: true, clusterStrikes: 0, premium15m: 0, at: 0,
});

describe("top-10 board", () => {
  it("fills to 10, replaces the weakest only by a margin, and resets daily", () => {
    let s = emptyBoard("2026-12-02");
    const twelve = Array.from({ length: 12 }, (_, i) => view(`C${i}`, `S${i}`, 60 + i));
    s = updateTopBoard(s, twelve, 1, "2026-12-02", { topN: 10 }).state;
    expect(s.entries).toHaveLength(TOP_N);
    expect(Math.min(...s.entries.map((e) => e.conviction))).toBe(62);
    // +3 over the weakest: not enough
    let r = updateTopBoard(s, [view("N1", "NEW1", 65)], 2, "2026-12-02", { topN: 10 });
    expect(r.events).toHaveLength(0);
    // +8: replaces the weakest
    r = updateTopBoard(r.state, [view("N2", "NEW2", 70)], 3, "2026-12-02", { topN: 10 });
    expect(r.events[0].type).toBe("replaced");
    expect(r.state.entries.some((e) => e.id === "N2")).toBe(true);
    expect(r.state.removed[0].entry.conviction).toBe(62);
    // tracks performance since entry
    r = updateTopBoard(r.state, [view("N2", "NEW2", 72, 1.5)], 4, "2026-12-02", { topN: 10 });
    const n2 = r.state.entries.find((e) => e.id === "N2")!;
    expect(n2.entryMid).toBe(1); expect(n2.maxMid).toBe(1.5);
    // new day: archived and cleared
    r = updateTopBoard(r.state, [], 5, "2026-12-03");
    expect(r.state.entries).toHaveLength(0);
    expect(r.state.archive[0].date).toBe("2026-12-02");
  });

  it("keeps one contract per idea and upgrades it when a clearly better strike appears", () => {
    let r = updateTopBoard(emptyBoard("d"), [view("A1", "AAPL", 60)], 1, "d");
    r = updateTopBoard(r.state, [view("A1", "AAPL", 60), view("A2", "AAPL", 63)], 2, "d");
    expect(r.state.entries.map((e) => e.id)).toEqual(["A1"]);
    r = updateTopBoard(r.state, [view("A1", "AAPL", 60), view("A3", "AAPL", 72)], 3, "d");
    expect(r.state.entries.map((e) => e.id)).toEqual(["A3"]);
    expect(r.events[0].type).toBe("upgraded");
    expect(r.state.entries[0].upgradedFrom).toEqual(["AAPL A1"]);
  });
});
