import { optionsSession, isTradingDayNy, closeMinuteOn, US_MARKET_HOLIDAYS } from "@/lib/options/session";
import { tradingDaysBetween, updatePaperTrade, openPaperTrade } from "@/lib/options/paperSim";

const ny = (iso: string) => new Date(iso).getTime(); // ISO with offset

describe("v4.20 market calendar", () => {
  it("Christmas 2026 is not a trading day; a normal Monday is", () => {
    expect(isTradingDayNy(ny("2026-12-25T15:00:00-05:00"))).toBe(false);
    expect(isTradingDayNy(ny("2026-12-14T10:00:00-05:00"))).toBe(true);
    expect(US_MARKET_HOLIDAYS.has("2027-01-01")).toBe(true);
  });
  it("early close on 24 Dec: RTH ends at 13:00", () => {
    const close = closeMinuteOn("2026-12-24");
    expect(close).toBe(13 * 60);
    expect(optionsSession(12 * 60 + 59, true, close)).toBe("RTH");
    expect(optionsSession(13 * 60 + 5, true, close)).toBe("POST");
    expect(optionsSession(14 * 60, true, close)).toBe("CLOSED");
  });
  it("holidays do not count as held trading days", () => {
    expect(tradingDaysBetween("2026-12-24", "2026-12-28")).toBe(1); // 25th closed, weekend, Mon 28th
  });
});

describe("v4.20 paper trade without any quote", () => {
  const base = () => openPaperTrade({ contractId: "O:SPY261218C00700000", label: "SPY 700C", ask: 1, stop: 0.6, target: 1.5, expiration: "2026-12-18", now: ny("2026-12-14T07:40:00-05:00"), date: "2026-12-14", features: { conviction: 70, okCount: 0, dayType: "RANGE", session: "PRE", hour: "07", right: "call", underlying: "SPY", dteBucket: "0-7", premiumBucket: "0.5-1", passed: [] } as never, maxHoldMin: 60 });
  it("does not book a −100% time exit before any sane quote arrived", () => {
    const t = updatePaperTrade(base(), null, ny("2026-12-14T15:55:00-05:00"), "2026-12-14", 15 * 60 + 55, null);
    expect(t.status).toBe("OPEN");
  });
  it("still time-exits once a real quote exists", () => {
    const t1 = updatePaperTrade(base(), 0.9, ny("2026-12-14T10:00:00-05:00"), "2026-12-14", 10 * 60, 0.95);
    const t2 = updatePaperTrade(t1, null, ny("2026-12-14T11:00:00-05:00"), "2026-12-14", 11 * 60, null);
    expect(t2.status).toBe("TIME");
    expect(t2.exit).toBe(0.9);
  });
});
