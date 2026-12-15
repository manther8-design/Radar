import { evaluateEntry, tapeFromBars, type UnderlyingTape, type EntryInput } from "@/lib/options/entrySignal";
import { updateTopBoard, emptyBoard } from "@/lib/options/topBoard";
import type { AnalystView } from "@/lib/options/analyst";

const checks = [{ key: "money", title: "", status: "pass" as const, note: "", points: 20, max: 25 }];
const inp = (o: Partial<EntryInput> = {}): EntryInput => ({
  right: "call", ask: 0.52, bid: 0.48, mid: 0.5, entryMid: 0.5, plan: null, checks, buyShare: 0.7, dte: 10, earningsInDays: null, marketModifier: 1, ...o,
});
const tape = (o: Partial<UnderlyingTape> = {}): UnderlyingTape => ({ price: 101, vwap: 100, hi15: 100.8, lo15: 100.2, dayHigh: 103, dayLow: 99, relVol15: 1.2, flowImb300: 0.3, at: 0, ...o });
const NOON = 12 * 60;

describe("entry signal", () => {
  it("GO when the stock breaks the trigger with 4/5 confirmations and good R:R", () => {
    const s = evaluateEntry(inp(), tape(), NOON, 100, 0);
    expect(s.state).toBe("GO");
    expect(s.trigger?.text).toContain("قمة آخر 15");
    expect(s.okCount).toBe(5);
    expect(s.maxEntry).toBe(0.63);
    expect(s.stop).toBe(0.25); expect(s.target).toBe(1);
    expect(s.contracts).toBe(3); // 100$ / ((0.52-0.25)*100) = 3.7 → 3
    expect(s.cost).toBe(156);
  });
  it("waits for a VWAP reclaim when the stock is below VWAP", () => {
    const s = evaluateEntry(inp(), tape({ price: 99, flowImb300: 0.2 }), NOON, 100, 0);
    expect(s.trigger?.text).toBe("استعادة VWAP");
    expect(s.state).toBe("WAIT");
  });
  it("ARMED near the level, but not GO without enough confirmations", () => {
    const s = evaluateEntry(inp({ buyShare: 0.3, marketModifier: 0.8 }), tape({ price: 100.7, flowImb300: -0.2 }), NOON, 100, 0);
    expect(s.state).toBe("ARMED");
    expect(s.headline).toContain("تأكيدات");
  });
  it("MISSED when the contract already ran past the max entry", () => {
    expect(evaluateEntry(inp({ ask: 0.7 }), tape(), NOON, 100, 0).state).toBe("MISSED");
  });
  it("blocks the first 10 minutes, late short-dated and earnings eve", () => {
    expect(evaluateEntry(inp(), tape(), 9 * 60 + 35, 100, 0).state).toBe("BLOCKED");
    expect(evaluateEntry(inp({ dte: 1 }), tape(), 15 * 60 + 40, 100, 0).state).toBe("BLOCKED");
    expect(evaluateEntry(inp({ earningsInDays: 1 }), tape(), NOON, 100, 0).state).toBe("BLOCKED");
  });
  it("puts mirror the logic", () => {
    const s = evaluateEntry(inp({ right: "put", buyShare: 0.7 }), tape({ price: 99, vwap: 100, lo15: 99.2, hi15: 99.8, dayLow: 97, flowImb300: -0.4 }), NOON, 100, 0);
    expect(s.state).toBe("GO");
    expect(s.trigger?.text).toContain("قاع آخر 15");
  });
  it("builds VWAP and 15-min range from session bars only", () => {
    const day = Date.UTC(2026, 11, 3);
    const min = (t: number) => Math.floor((t - day) / 60000) - 5 * 60; // fake NY = UTC-5
    const bars = [
      { t: day + (5 * 60 + 9 * 60) * 60000, h: 50, l: 50, c: 50, v: 1000 }, // 9:00 pre-market → ignored
      ...[0, 1, 2, 3, 4].map((i) => ({ t: day + (5 * 60 + 9 * 60 + 30 + i * 5) * 60000, h: 101 + i, l: 99 + i, c: 100 + i, v: 100 })),
    ];
    const tp = tapeFromBars(bars, null, null, day + 15 * 3600000, min, () => true)!;
    expect(tp.vwap).toBeCloseTo(102, 6);
    expect(tp.hi15).toBe(104); expect(tp.lo15).toBe(100); // last 3 completed bars (i=1..3)
    expect(tp.price).toBe(104);
  });
});

describe("Top-10 price cap", () => {
  const v = (id: string, ask: number): AnalystView => ({
    contractId: id, underlying: id, right: "call", strike: 1, expiration: "2026-12-18", dte: 10, label: id, conviction: 80, verdict: "READY",
    thesis: "", checks: [], whyThis: [], risks: [], plan: null, mid: ask - 0.02, bid: ask - 0.04, ask, premium: ask, underlyingPrice: 10,
    earningsInDays: null, delta: 0.3, iv: 0.4, buyShare: 0.7, buyShareEstimated: true, clusterStrikes: 0, premium15m: 0, at: 0,
  });
  it("keeps contracts above $2.00 out of the board", () => {
    const r = updateTopBoard(emptyBoard("d"), [v("CHEAP", 1.95), v("PRICEY", 2.4)], 1, "d");
    expect(r.state.entries.map((e) => e.id)).toEqual(["CHEAP"]);
  });
});

import { computeDayType, readIndex, regimeAdjust } from "@/lib/options/marketRegime";

describe("market day type", () => {
  const t = (o: Partial<UnderlyingTape>): UnderlyingTape => ({ price: 100, vwap: 101, hi15: 100.5, lo15: 99.5, dayHigh: 102, dayLow: 99, relVol15: 1, flowImb300: null, orHigh: 101.5, orLow: 100.5, open: 101.5, at: 0, ...o });
  it("detects a trend-down day from indices + breadth and blocks calls", () => {
    const idx = ["SPY", "QQQ", "IWM"].map((s) => readIndex(s, t({}), 101.2)!);
    expect(idx[0].downVotes).toBe(3);
    const watch = [t({}), t({}), t({}), t({ price: 102 }), t({})];
    const d = computeDayType(idx, watch, 0);
    expect(d.kind).toBe("TREND_DOWN");
    expect(d.breadthBelowVwap).toBeCloseTo(0.8, 6);
    expect(regimeAdjust("TREND_DOWN", "call")).toBeLessThan(0);
    const call = evaluateEntry(inp({ dayType: "TREND_DOWN" }), tape(), NOON, 100, 0);
    expect(call.state).toBe("BLOCKED");
    expect(call.headline).toContain("هبوط عام");
  });
  it("chop when indices disagree", () => {
    const d = computeDayType([readIndex("SPY", t({}), 101.2)!, readIndex("QQQ", t({ price: 103, vwap: 101 }), 101)!], [], 0);
    expect(d.kind).toBe("CHOP");
  });
  it("trend days allow puts 5 minutes after the open", () => {
    const put = evaluateEntry(inp({ right: "put", dayType: "TREND_DOWN" }), tape({ price: 99, vwap: 100, lo15: 99.2, hi15: 99.8, dayLow: 97, flowImb300: -0.4 }), 9 * 60 + 36, 100, 0);
    expect(put.state).toBe("GO");
  });
});

describe("board options", () => {
  const mk = (id: string, und: string, exp: string, conviction: number): AnalystView => ({
    contractId: id, underlying: und, right: "put", strike: 1, expiration: exp, dte: 10, label: id, conviction, verdict: "READY",
    thesis: "", checks: [], whyThis: [], risks: [], plan: null, mid: 0.5, bid: 0.48, ask: 0.52, premium: 0.5, underlyingPrice: 10,
    earningsInDays: null, delta: 0.3, iv: 0.4, buyShare: 0.7, buyShareEstimated: true, clusterStrikes: 0, premium15m: 0, at: 0,
  });
  it("v4.25: any board keeps ONE idea per stock+direction (no SPY flood via daily expirations) and respects a custom max price", () => {
    const views = ["2026-12-11", "2026-12-18", "2026-12-24", "2027-01-15"].map((e, i) => mk(`SPY${i}`, "SPY", e, 70 + i));
    let r = updateTopBoard(emptyBoard("d"), views, 1, "d", { topN: 50, maxPremium: 2 });
    expect(r.state.entries).toHaveLength(1);
    expect(r.state.entries[0].id).toBe("SPY3"); // the strongest expiration wins the idea
    r = updateTopBoard(emptyBoard("d"), views, 1, "d", { topN: 10, maxPremium: 2 });
    expect(r.state.entries).toHaveLength(1);
    r = updateTopBoard(emptyBoard("d"), views, 1, "d", { topN: 50, maxPremium: 0.4 });
    expect(r.state.entries).toHaveLength(0);
  });
});
