import { abStats, tapeOf, livePnl, closedDollars, type PaperTrade } from "@/lib/options/paperSim";
import { riskToday, riskGate, qtyFor, DEFAULT_RISK } from "@/lib/options/risk";
import { replayHalfTrail, compareExitPolicies, replayTrailOnly, DEFAULT_EXIT } from "@/lib/options/tuning";
import { formatReport } from "@/lib/notify/telegramFormat";

const T = (o: Partial<PaperTrade>): PaperTrade => ({
  id: Math.random().toString(36), contractId: "c", label: "x", entryAt: Date.parse("2026-12-15T15:00:00Z"), entryDate: "2026-12-15", entry: 1, stop: 0.6, target: 2,
  expiration: "2026-12-18", status: "OPEN", exitAt: null, exit: null, maxBid: 0, lastBid: null, lastAt: 0,
  features: { conviction: 70, okCount: 3, dayType: "CHOP", session: "RTH", hour: "10", right: "put", underlying: "SPY", dteBucket: "3-7", premiumBucket: "0.5-1", passed: [], buyShareEstimated: false, oiConfirmed: false },
  source: "go", ...o,
});
const ny = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

describe("v4.24 A/B, risk, exits, tape", () => {
  it("A/B compares variants on the same signals", () => {
    const g = "G1";
    const trades = [
      T({ status: "WIN", exit: 1.5, ab: { group: g, variant: "hunter", delta: 0.15 } }),
      T({ source: "ab", status: "WIN", exit: 1.8, ab: { group: g, variant: "atm", delta: 0.5 } }),
      T({ source: "ab", status: "LOSS", exit: 0.5, ab: { group: g, variant: "cheap", delta: 0.1 } }),
    ];
    const r = abStats(trades);
    expect(r.find((x) => x.variant === "atm")!.vsHunter).toBeCloseTo(30, 5);
    expect(r.find((x) => x.variant === "cheap")!.vsHunter).toBeCloseTo(-100, 5);
  });
  it("daily loss limit blocks new GO trades; max open bets too", () => {
    const now = Date.parse("2026-12-15T18:00:00Z");
    const trades = [T({ status: "LOSS", exit: 0, exitAt: now, qty: 2, entry: 1.6 }), T({ lastBid: 0.5, features: { ...T({}).features, underlying: "QQQ" } })];
    const rt = riskToday(trades, "2026-12-15", DEFAULT_RISK, ny);
    expect(rt.realized).toBe(-320);
    expect(riskGate(rt, DEFAULT_RISK, { underlying: "AAPL", right: "call" }, trades).ok).toBe(false);
    const ok = riskToday([], "2026-12-15", DEFAULT_RISK, ny);
    expect(riskGate(ok, DEFAULT_RISK, { underlying: "AAPL", right: "call" }, []).ok).toBe(true);
    const many = ["A", "B", "C", "D"].map((u) => T({ lastBid: 1, features: { ...T({}).features, underlying: u } }));
    expect(riskGate(riskToday(many, "2026-12-15", DEFAULT_RISK, ny), DEFAULT_RISK, { underlying: "E", right: "put" }, many).ok).toBe(false);
    expect(qtyFor(90, DEFAULT_RISK)).toBe(2);
    expect(qtyFor(70, DEFAULT_RISK)).toBe(1);
  });
  it("qty scales dollars, not returns", () => {
    expect(livePnl(T({ lastBid: 1.5, qty: 2 }))!.dollars).toBe(100);
    expect(closedDollars(T({ exit: 2, qty: 3, status: "WIN" }))).toBe(300);
  });
  it("half at 2× + trailing keeps half the move", () => {
    const path: Array<[number, number]> = [[1, 1.2], [5, 2.1], [10, 3.0], [20, 2.0]];
    expect(replayHalfTrail(path, 1, 0.4, 0.3)).toBeCloseTo(100, 5); // 50% at +100%, rest out at 2.0 (+100%)
    expect(replayTrailOnly(path, 1, 0.4, 0.3)).toBeCloseTo(100, 5);
  });
  it("compares exit policies on recorded paths", () => {
    const tr = [T({ status: "WIN", exit: 2, exitAt: 1, path: [[1, 1.2], [5, 2.1], [10, 3], [20, 2]] })];
    const rows = compareExitPolicies(tr, () => DEFAULT_EXIT(5));
    expect(rows.map((r) => r.key)).toEqual(["actual", "rule", "half", "day", "x3", "trail"]);
    expect(rows[0].expectancy).toBeCloseTo(100, 5);
  });
  it("tape: with / against the market's trend day", () => {
    expect(tapeOf("TREND_DOWN", "put")).toBe("with");
    expect(tapeOf("TREND_UP", "put")).toBe("against");
    expect(tapeOf("CHOP", "call")).toBe("neutral");
  });
  it("Telegram report counts independent bets", () => {
    const row = (label: string) => ({ contractId: label, label, discoveredAt: 0, entry: 1, peak: 2, last: 1, mfePct: 100, maePct: 0, returnPct: 0, timeToPeakMin: 1, early: 1, whale: 1, quality: 1, trap: 0, dte: 2, tradeLevel: false, tracking: false });
    const txt = formatReport({ date: "2026-12-15", test: false, totalSignals: 3, reached50: 3, reached100: 3, reached200: 0, collapsed: 0, avgMfePct: 100, avgMaePct: 0, medianTimeToPeakMin: 1, hitRate100Pct: null, byEarly: [], top: [], worst: [], note: "", rows: [row("SPY 2026-12-16 687 P"), row("SPY 2026-12-17 683 P"), row("QQQ 2026-12-16 600 C")], paper: { trades: 5, bets: 2, betWins: 1, dollars: 120 } } as never);
    expect(txt).toContain("الرهانات المستقلة: 2");
    expect(txt).toContain("5 صفقة = 2 رهاناً");
  });
});
