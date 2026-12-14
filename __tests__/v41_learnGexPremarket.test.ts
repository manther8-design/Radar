import { optionsSession } from "@/lib/options/session";
import { openPaperTrade, updatePaperTrade, paperStats, tradingDaysBetween, type PaperFeatures } from "@/lib/options/paperSim";
import { newOiWatch, confirmOi } from "@/lib/options/oiConfirm";
import { buildModel, learnedAdjustment, MIN_TOTAL } from "@/lib/options/learning";
import { computeGex } from "@/lib/options/gex";
import { eventBlockAt, upcomingEvents } from "@/lib/options/catalysts";
import { rankPremarket } from "@/lib/options/premarket";
import { evaluateEntry, type UnderlyingTape } from "@/lib/options/entrySignal";

const F = (o: Partial<PaperFeatures> = {}): PaperFeatures => ({ conviction: 72, okCount: 5, dayType: "CHOP", session: "RTH", hour: "10", right: "call", underlying: "NVDA", dteBucket: "8-21", premiumBucket: "0.5-1", passed: ["money"], buyShareEstimated: true, oiConfirmed: false, ...o });

describe("sessions", () => {
  it("maps NY minutes to options sessions (Cboe GTH 07:30–09:25)", () => {
    expect(optionsSession(7 * 60 + 29)).toBe("CLOSED");
    expect(optionsSession(7 * 60 + 30)).toBe("PRE");
    expect(optionsSession(9 * 60 + 26)).toBe("GAP");
    expect(optionsSession(10 * 60)).toBe("RTH");
    expect(optionsSession(16 * 60 + 5)).toBe("POST");
    expect(optionsSession(10 * 60, false)).toBe("CLOSED");
  });
  it("pre-market entries need a tight spread and never fire in the first 10 minutes", () => {
    const tape: UnderlyingTape = { price: 101, vwap: 100, hi15: 100.8, lo15: 100.2, dayHigh: 103, dayLow: 99, relVol15: 1.2, flowImb300: 0.3, at: 0 };
    const base = { right: "call" as const, mid: 0.5, entryMid: 0.5, plan: null, checks: [{ key: "money", title: "", status: "pass" as const, note: "", points: 20, max: 25 }], buyShare: 0.7, dte: 10, earningsInDays: null, marketModifier: 1, session: "PRE" as const };
    expect(evaluateEntry({ ...base, ask: 0.52, bid: 0.48 }, tape, 7 * 60 + 35, 100, 0).state).toBe("BLOCKED");
    expect(evaluateEntry({ ...base, ask: 0.6, bid: 0.4 }, tape, 8 * 60, 100, 0).headline).toContain("السبريد");
    const ok = evaluateEntry({ ...base, ask: 0.52, bid: 0.48 }, tape, 8 * 60, 100, 0);
    expect(ok.state).toBe("GO");
    expect(ok.notes.join(" ")).toContain("Limit");
    expect(evaluateEntry({ ...base, ask: 0.52, bid: 0.48, session: "GAP" }, tape, 9 * 60 + 27, 100, 0).state).toBe("BLOCKED");
  });
});

describe("paper simulation", () => {
  const t0 = openPaperTrade({ contractId: "O:NVDA261218C00200000", label: "NVDA 200C", ask: 0.5, stop: 0.25, target: 1, expiration: "2026-12-18", now: 1, date: "2026-12-07", features: F() });
  it("exits at target / stop at the bid", () => {
    expect(updatePaperTrade(t0, 1.05, 2, "2026-12-07", 11 * 60).status).toBe("WIN");
    const l = updatePaperTrade(t0, 0.2, 2, "2026-12-07", 11 * 60);
    expect(l.status).toBe("LOSS"); expect(l.exit).toBe(0.2);
  });
  it("time exit on the 3rd trading day at 15:50 using the last bid", () => {
    expect(tradingDaysBetween("2026-12-04", "2026-12-07")).toBe(1); // Fri → Mon
    let t = updatePaperTrade(t0, 0.6, 2, "2026-12-08", 15 * 60 + 50);
    expect(t.status).toBe("OPEN");
    t = updatePaperTrade(t, 0.55, 3, "2026-12-09", 15 * 60 + 51);
    expect(t.status).toBe("TIME"); expect(t.exit).toBe(0.55);
  });
  it("stats", () => {
    const w = updatePaperTrade(t0, 1.05, 2, "2026-12-07", 11 * 60);
    const l = updatePaperTrade({ ...t0, id: "x" }, 0.2, 2, "2026-12-07", 11 * 60);
    const s = paperStats([w, l]);
    expect(s.closed).toBe(2); expect(s.winRate).toBe(0.5);
    expect(s.avgReturn).toBeCloseTo((100 - 60) / 2, 6);
  });
});

describe("OI confirmation & learning", () => {
  it("classifies next-day OI change vs the day's volume", () => {
    const w = newOiWatch({ contractId: "c", underlying: "NVDA", label: "x", date: "2026-12-07", oi: 1000, volume: 4000 });
    expect(confirmOi(w, 3500, "2026-12-07").verdict).toBe("PENDING"); // same day
    expect(confirmOi(w, 3500, "2026-12-08").verdict).toBe("OPENED");
    expect(confirmOi(w, 1800, "2026-12-08").verdict).toBe("PARTIAL");
    expect(confirmOi(w, 900, "2026-12-08").verdict).toBe("CLOSED");
  });
  it("learns bounded lifts only after enough trades", () => {
    const mk = (hour: string, win: boolean, i: number) => ({ ...openPaperTrade({ contractId: `c${i}`, label: "x", ask: 0.5, stop: 0.25, target: 1, expiration: "2026-12-18", now: i, date: `2026-12-07#${i}`, features: F({ hour }) }), status: (win ? "WIN" : "LOSS") as "WIN" | "LOSS", exit: win ? 1 : 0.25, exitAt: i + 1 });
    const few = Array.from({ length: 10 }, (_, i) => mk("10", true, i));
    expect(buildModel(few, 1000).ready).toBe(false);
    const trades = [...Array.from({ length: 20 }, (_, i) => mk("10", i < 16, i)), ...Array.from({ length: 20 }, (_, i) => mk("15", i < 4, 100 + i))];
    const m = buildModel(trades, 1000);
    expect(m.total).toBeGreaterThanOrEqual(MIN_TOTAL);
    expect(m.lifts.hour["10"].lift).toBeGreaterThan(0.1);
    expect(m.lifts.hour["15"].lift).toBeLessThan(-0.1);
    const good = learnedAdjustment(m, { hour: "10", underlying: "NVDA", dayType: "CHOP", session: "RTH", right: "call", dteBucket: "8-21", premiumBucket: "0.5-1", oiConfirmed: false });
    const bad = learnedAdjustment(m, { hour: "15", underlying: "NVDA", dayType: "CHOP", session: "RTH", right: "call", dteBucket: "8-21", premiumBucket: "0.5-1", oiConfirmed: false });
    expect(good.adjust).toBeGreaterThan(0); expect(bad.adjust).toBeLessThan(0);
    expect(Math.abs(good.adjust)).toBeLessThanOrEqual(10);
    expect(good.reasons[0]).toContain("الساعة");
  });
});

describe("GEX, catalysts, pre-market", () => {
  it("finds walls and the gamma flip", () => {
    const rows = [
      { strike: 90, right: "put" as const, openInterest: 5000, gamma: 0.03 },
      { strike: 95, right: "put" as const, openInterest: 8000, gamma: 0.05 },
      { strike: 100, right: "call" as const, openInterest: 3000, gamma: 0.06 },
      { strike: 105, right: "call" as const, openInterest: 9000, gamma: 0.05 },
      { strike: 110, right: "call" as const, openInterest: 4000, gamma: 0.03 },
    ];
    const g = computeGex("X", 101, rows, 0)!;
    expect(g.callWall).toBe(105);
    expect(g.putWall).toBe(95);
    expect(g.flip).not.toBeNull();
    expect(g.flip!).toBeGreaterThan(95); expect(g.flip!).toBeLessThan(110);
  });
  it("blocks entries around FOMC and CPI", () => {
    expect(eventBlockAt("2026-12-09", 13 * 60 + 50)).toContain("FOMC");
    expect(eventBlockAt("2026-12-09", 12 * 60)).toBeNull();
    expect(eventBlockAt("2026-12-10", 8 * 60 + 20)).toContain("CPI");
    expect(upcomingEvents("2026-12-04", 7).map((e) => e.kind)).toEqual(["FOMC", "CPI"]);
  });
  it("ranks pre-market movers", () => {
    const r = rankPremarket([
      { symbol: "A", prevClose: 100, price: 104, premarketVolume: 300_000, refVolume: 100_000, earningsToday: true, oiOpened: 2, optionsLivePre: true },
      { symbol: "B", prevClose: 100, price: 100.1, premarketVolume: 1000, refVolume: 100_000, earningsToday: false, oiOpened: 0, optionsLivePre: false },
      { symbol: "C", prevClose: 50, price: 48, premarketVolume: 50_000, refVolume: 100_000, earningsToday: false, oiOpened: 0, optionsLivePre: false },
    ]);
    expect(r[0].symbol).toBe("A"); expect(r[0].direction).toBe("UP");
    expect(r.find((p) => p.symbol === "C")!.direction).toBe("DOWN");
    expect(r[0].reasons.join(" ")).toContain("أرباح");
  });
});

import { livePnl } from "@/lib/options/paperSim";
describe("live P&L", () => {
  it("measures at the bid with progress from stop to target", () => {
    const t = openPaperTrade({ contractId: "c", label: "x", ask: 0.5, stop: 0.25, target: 1, expiration: "2026-12-18", now: 1, date: "2026-12-07", features: F() });
    expect(livePnl(t)).toBeNull();
    const up = updatePaperTrade(t, 0.75, 2, "2026-12-07", 11 * 60, 0.77);
    expect(livePnl(up)).toEqual({ pct: 50, dollars: 25, progress: 0.5 });
    expect(up.lastMid).toBe(0.77);
    const dn = updatePaperTrade(t, 0.375, 3, "2026-12-07", 11 * 60);
    expect(livePnl(dn)!.progress).toBeCloseTo(-0.5, 6);
    expect(dn.minBid).toBe(0.375);
  });
});
