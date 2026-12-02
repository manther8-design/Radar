import { buildSummaryRow, sortSummary } from "@/lib/engine/watchSummary";
import { emptyWatchCard, type WatchCardState } from "@/lib/engine/watchSnapshot";
import { useWatchBoardStore, MAX_WATCH_SYMBOLS } from "@/lib/store/watchBoardStore";
import type { MtfConfluenceReport } from "@/lib/engine/v4/mtfConfluence";

const NOW = Date.UTC(2026, 2, 2, 16);
const mtf = (bull: number, bear: number): MtfConfluenceReport => {
  const keys = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;
  return {
    symbol: "X", frames: keys.map((tf, i) => ({ tf, roleAr: "", bias: i < bull ? "BULLISH" : i < bull + bear ? "BEARISH" : "NEUTRAL", strength: 60, rvol: 1, structure: "RANGE", barsUsed: 50 })),
    bullishCount: bull, bearishCount: bear, neutralCount: 8 - bull - bear, totalFrames: 8, dominantBias: bull > bear ? "BULLISH" : "BEARISH",
    headlineAr: "", headlineEn: "", conflictWarningAr: null, conflictWarningEn: null, alignmentScore: Math.round((Math.max(bull, bear) / 8) * 100),
  };
};
const card = (o: Partial<WatchCardState> = {}): WatchCardState => ({ ...emptyWatchCard("AAA"), status: "ready", price: 100, changePct: 1.2, upProb: 60, downProb: 20, ...o });
const radar = (direction: "CALL" | "PUT" | "WAIT", score: number) => ({
  score, direction, excluded: false, timing: "EARLY", timingAr: "مبكر", alertStateAr: "فرصة", grade: "A", rvol: 2.3,
  accumulation: { isEarlyAccumulation: true }, dataConfidence: { score: 70 },
  plan: { entryZone: [99, 100.5], stopLoss: 97, targets: [104, 106], riskPerShare: 3, riskPct: 3, riskReward: 1.5, entryPosition: "IN_ZONE", support: 98, resistance: 102, atr: 1.5 },
}) as unknown as WatchCardState["radar40"];

describe("Watch summary rows", () => {
  it("maps every timeframe to an arrow and marks missing data", () => {
    const r = buildSummaryRow({ card: card(), mtf: mtf(5, 2), now: NOW });
    expect(r.frames["1m"].arrow).toBe("up");
    expect(r.frames["1d"].arrow).toBe("down");
    expect(r.frames["1w"].arrow).toBe("flat");
    expect(buildSummaryRow({ card: card(), now: NOW }).frames["5m"].arrow).toBe("none");
  });
  it("leans up when independent sources agree, with activation above and invalidation below", () => {
    const r = buildSummaryRow({ card: card({ radar40: radar("CALL", 82) }), mtf: mtf(6, 1), now: NOW });
    expect(r.lean.side).toBe("up");
    expect(r.lean.agree).toBeGreaterThanOrEqual(3);
    expect(r.lean.strength).toBeGreaterThan(60);
    expect(r.lean.strength).toBeLessThanOrEqual(95);
    expect(r.trigger.activate).toBe(102);
    expect(r.trigger.invalidate).toBe(97);
    expect(r.trigger.activateDistPct).toBeCloseTo(2, 5);
    expect(r.target1).toBe(104);
  });
  it("leans down with mirrored levels", () => {
    const r = buildSummaryRow({ card: card({ radar40: radar("PUT", 80), upProb: 15, downProb: 70 }), mtf: mtf(1, 6), now: NOW });
    expect(r.lean.side).toBe("down");
    expect(r.trigger.activate).toBe(98);
    expect(r.trigger.invalidate).toBe(102);
  });
  it("stays neutral on conflicting or insufficient evidence", () => {
    expect(buildSummaryRow({ card: card({ upProb: 0, downProb: 0 }), now: NOW }).lean.side).toBe("neutral");
    expect(buildSummaryRow({ card: card({ radar40: radar("CALL", 70), upProb: 20, downProb: 60 }), mtf: mtf(2, 5), now: NOW }).lean.side).not.toBe("up");
  });
  it("sorts by lean strength and by radar score", () => {
    const a = buildSummaryRow({ card: card({ symbol: "A", radar40: radar("CALL", 90) }), mtf: mtf(7, 0), now: NOW });
    const b = buildSummaryRow({ card: card({ symbol: "B", radar40: radar("CALL", 40) }), mtf: mtf(3, 2), now: NOW });
    expect(sortSummary([b, a], "lean")[0].symbol).toBe("A");
    expect(sortSummary([b, a], "radar")[0].symbol).toBe("A");
    expect(sortSummary([b, a], "watch")[0].symbol).toBe("B");
  });
});

describe("Watch list editing", () => {
  beforeEach(() => useWatchBoardStore.getState().resetDefaults());
  it("changes any slot, adds new symbols and removes", () => {
    const st = useWatchBoardStore.getState();
    st.setSlot(3, "rklb");
    expect(useWatchBoardStore.getState().symbols[3]).toBe("RKLB");
    expect(st.addSymbol("acmr")).toBeNull();
    expect(useWatchBoardStore.getState().symbols).toHaveLength(21);
    expect(st.addSymbol("ACMR")).toContain("موجود");
    expect(st.addSymbol("bad symbol!")).toBe("رمز غير صالح");
    st.removeSymbol(0);
    expect(useWatchBoardStore.getState().symbols).toHaveLength(20);
    st.setSlot(1, useWatchBoardStore.getState().symbols[2]); // duplicate rejected
    expect(new Set(useWatchBoardStore.getState().symbols).size).toBe(20);
  });
  it("caps the list at the maximum", () => {
    const st = useWatchBoardStore.getState();
    for (let i = 0; i < 60; i++) st.addSymbol(`Z${i}`);
    expect(useWatchBoardStore.getState().symbols.length).toBe(MAX_WATCH_SYMBOLS);
  });
});
