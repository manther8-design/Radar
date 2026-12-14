import { betStats, betKey } from "@/lib/options/paperSim";
import { groupBets, betOfLabel } from "@/lib/options/dailyReport";
import { useLearnStore, MAX_OPEN_PER_BET } from "@/lib/store/learnStore";

const tr = (u: string, r: "call" | "put", d: string, entry: number, exit: number) =>
  ({ id: `${u}${r}${d}${entry}${exit}`, contractId: `${u}${entry}${exit}`, label: u, entryAt: 1, entryDate: d, entry, stop: 0, target: 9, exit, exitAt: 2, status: exit > entry ? "WIN" : "LOSS", source: "go", features: { underlying: u, right: r } }) as never;

describe("v4.23 independent bets", () => {
  it("ten SPY puts on one day are one bet", () => {
    const closed = [...Array.from({ length: 10 }, (_, i) => tr("SPY", "put", "2026-12-14", 1, 2 + i / 10)), tr("QQQ", "call", "2026-12-14", 1, 0.5)];
    const b = betStats(closed);
    expect(b.n).toBe(2);
    expect(b.wins).toBe(1);
    expect(betKey(closed[0])).toBe("SPY|put|2026-12-14");
  });
  it("groups the signal table by underlying + direction", () => {
    expect(betOfLabel("SPY 2026-12-16 687 P")).toEqual({ underlying: "SPY", right: "P" });
    const rows = ["SPY 2026-12-16 687 P", "SPY 2026-12-17 683 P", "QQQ 2026-12-16 600 C"].map((label, i) => ({ contractId: label, label, discoveredAt: i, entry: 1, peak: 2, last: 1, mfePct: 100 + i, maePct: 0, returnPct: 0, timeToPeakMin: 1, early: 1, whale: 1, quality: 1, trap: 0, dte: 2, tradeLevel: false, tracking: false }));
    const g = groupBets(rows);
    expect(g.length).toBe(2);
    expect(g.find((x) => x.underlying === "SPY")!.rows.length).toBe(2);
  });
  it("opens at most MAX_OPEN_PER_BET trades on the same underlying + direction", () => {
    useLearnStore.setState({ trades: [] });
    const f = { conviction: 70, okCount: 3, dayType: "RANGE", session: "RTH", hour: "10", right: "put", underlying: "SPY", dteBucket: "0-7", premiumBucket: "1-2", passed: [] } as never;
    let opened = 0;
    for (let k = 0; k < 6; k++) if (useLearnStore.getState().openTrade({ contractId: `O:SPY261216P00${680 + k}000`, label: "x", ask: 1, stop: 0.6, target: 1.5, expiration: "2026-12-16", now: 1000 + k, date: "2026-12-15", features: f })) opened++;
    expect(opened).toBe(MAX_OPEN_PER_BET);
  });
});
