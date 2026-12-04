import { fibLeg, readFib } from "@/lib/options/fibonacci";
import { diversify, DEFAULT_DIVERSIFY } from "@/lib/options/portfolio";
import { clusterOf } from "@/lib/options/sectors";
import { evaluateEntry, tapeFromBars } from "@/lib/options/entrySignal";

// NVDA-like down leg: 147.38 → 136.51 (the user's chart)
const leg = (() => {
  const bars = [
    { t: 1, h: 147.38, l: 146 }, { t: 2, h: 146, l: 144 }, { t: 3, h: 145, l: 142 }, { t: 4, h: 142, l: 139 },
    { t: 5, h: 139.5, l: 136.51 }, { t: 6, h: 138.5, l: 137 }, { t: 7, h: 139, l: 137.5 },
  ];
  return fibLeg(bars)!;
})();

describe("fibonacci", () => {
  it("finds the latest leg and levels", () => {
    expect(leg.dir).toBe("down");
    expect(leg.levels["0.618"]).toBeCloseTo(143.2277, 3);
    expect(leg.levels["0.382"]).toBeCloseTo(140.6623, 3);
    expect(leg.levels["0.236"]).toBeCloseTo(139.0753, 3);
    expect(leg.ext1272).toBeCloseTo(133.553, 2);
  });
  it("puts: golden zone confirms continuation, beyond 0.786 breaks it", () => {
    expect(readFib(leg, "put", 142).ok).toBe(true);
    expect(readFib(leg, "put", 142).targets[0]).toBe(136.51);
    expect(readFib(leg, "put", 146).ok).toBe(false);
    expect(readFib(leg, "put", 136.7).ok).toBe(false); // chasing at the low
  });
  it("calls against the down leg need a 0.618 reclaim", () => {
    expect(readFib(leg, "call", 138.3).ok).toBe(false);
    expect(readFib(leg, "call", 144).ok).toBe(true);
  });
  it("adds Fibonacci as a confirmation inside the entry signal", () => {
    const day = Date.UTC(2026, 11, 3);
    const bars = [147.38, 146, 145, 142, 139.5, 138.5, 141.5, 142.2].map((h, i) => ({ t: day + (14 * 60 + 30 + i * 5) * 60000, h, l: [146, 144, 142, 139, 136.51, 137, 140, 141.6][i], c: [146.5, 144.5, 142.5, 139.5, 137, 138, 141, 141.8][i], v: 1000 }));
    const tape = tapeFromBars(bars, 141.8, -0.3, day + 16 * 3600000, (t) => Math.floor((t - day) / 60000) - 5 * 60, () => true)!;
    expect(tape.fib?.dir).toBe("down");
    const s = evaluateEntry({ right: "put", ask: 0.52, bid: 0.48, mid: 0.5, entryMid: 0.5, plan: null, checks: [{ key: "money", title: "", status: "pass", note: "", points: 20, max: 25 }], buyShare: 0.7, dte: 10, earningsInDays: null, marketModifier: 1 }, tape, 12 * 60, 100, 0);
    const fib = s.confirmations.find((c) => c.key === "fib")!;
    expect(fib.ok).toBe(true);
    expect(s.fibTargets?.[0]).toBe(136.51);
    expect(s.notes.join(" ")).toContain("📐");
  });
});

describe("diversification", () => {
  const rules = DEFAULT_DIVERSIFY(100);
  it("clusters correlated names", () => {
    expect(clusterOf("NVDA")).toBe("semis"); expect(clusterOf("AMD")).toBe("semis"); expect(clusterOf("XYZ")).toBe("other:XYZ");
  });
  it("approves strongest first and blocks same-stock / same-cluster / one-sided books", () => {
    const blocked = diversify([
      { id: "nvda", underlying: "NVDA", right: "put", conviction: 90, risk: 100 },
      { id: "amd", underlying: "AMD", right: "put", conviction: 80, risk: 100 },
      { id: "mu", underlying: "MU", right: "put", conviction: 70, risk: 100 },
      { id: "nvda2", underlying: "NVDA", right: "call", conviction: 60, risk: 100 },
      { id: "tsla", underlying: "TSLA", right: "put", conviction: 50, risk: 100 },
      { id: "coin", underlying: "COIN", right: "put", conviction: 40, risk: 100 },
    ], [], rules, false);
    expect(blocked.nvda).toBeUndefined();
    expect(blocked.amd).toBeUndefined();
    expect(blocked.mu).toContain("أشباه الموصلات");
    expect(blocked.nvda2).toContain("NVDA");
    expect(blocked.tsla).toBeUndefined();
    expect(blocked.coin).toContain("بوت"); // 4 of 4 would be puts > 75 %
  });
  it("trend days allow a more one-sided book and risk caps hold", () => {
    const open = [{ underlying: "TSLA", right: "put" as const, risk: 100 }, { underlying: "AAPL", right: "put" as const, risk: 100 }, { underlying: "SPY", right: "put" as const, risk: 100 }, { underlying: "UBER", right: "call" as const, risk: 100 }];
    expect(diversify([{ id: "x", underlying: "COIN", right: "put", conviction: 50, risk: 100 }], open, rules, true).x).toBeUndefined(); // 80 % ≤ 90 % on a trend day
    expect(diversify([{ id: "x", underlying: "COIN", right: "put", conviction: 50, risk: 100 }], open, rules, false).x).toContain("بوت"); // 80 % > 75 % otherwise
    expect(diversify([{ id: "y", underlying: "COIN", right: "put", conviction: 50, risk: 400 }], open, rules, true).y).toContain("المخاطرة");
  });
});

import { buildExport, tradesCsv } from "@/lib/options/exportPerformance";
import { openPaperTrade } from "@/lib/options/paperSim";
import { buildModel } from "@/lib/options/learning";
describe("performance export", () => {
  const f = { conviction: 70, okCount: 5, dayType: "CHOP", session: "RTH", hour: "10", right: "call" as const, underlying: "NVDA", dteBucket: "8-21" as const, premiumBucket: "0.5-1" as const, passed: ["money", "side"], buyShareEstimated: true, oiConfirmed: false };
  const t = { ...openPaperTrade({ contractId: "O:NVDA261218C00150000", label: "NVDA 150C, \"x\"", ask: 0.5, stop: 0.25, target: 1, expiration: "2026-12-18", now: Date.UTC(2026, 11, 4, 15), date: "2026-12-04", features: f }), status: "WIN" as const, exit: 1, exitAt: Date.UTC(2026, 11, 4, 16) };
  it("CSV has a UTF-8 BOM, header and escaped cells", () => {
    const csv = tradesCsv([t]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\n");
    expect(lines[0].startsWith("source,label,contractId")).toBe(true);
    expect(lines[1]).toContain('"NVDA 150C, ""x"""');
    expect(lines[1]).toContain(",100.00,");
    expect(lines[1]).toContain("money|side");
  });
  it("JSON bundle carries trades, model and settings", () => {
    const j = buildExport({ appVersion: "4.5.0", trades: [t], oiWatch: [], model: buildModel([t]), exitParams: {}, journal: [], boardArchive: null, settings: { topN: 50 }, now: 0 });
    expect(j.kind).toBe("stock-order-flow-performance");
    expect(j.summary.closedGo).toBe(1);
    expect(j.trades).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(j)).settings.topN).toBe(50);
  });
});
