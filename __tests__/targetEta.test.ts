import { estimateTargetEta, targetProgress } from "@/lib/engine/targetEta";

describe("target ETA and progress helper", () => {
  it("returns reached for targets passed in trade direction", () => {
    const eta = estimateTargetEta({ currentPrice: 105, targetPrice: 104, atr: 2, timeframe: "15m", side: "buy", trend: "up" });
    expect(eta.reached).toBe(true);
    expect(eta.label).toMatch(/وصل/);
  });
  it("produces wider ETA in choppy markets", () => {
    const aligned = estimateTargetEta({ currentPrice: 100, targetPrice: 110, atr: 2, timeframe: "1h", side: "buy", trend: "up" });
    const chop = estimateTargetEta({ currentPrice: 100, targetPrice: 110, atr: 2, timeframe: "1h", side: "buy", trend: "chop" });
    expect(chop.maxBars).toBeGreaterThan(aligned.maxBars);
  });
  it("clamps target progress", () => {
    expect(targetProgress(100, 105, 110, "buy" )).toBe(50);
    expect(targetProgress(100, 95, 90, "sell" )).toBe(50);
    expect(targetProgress(100, 120, 110, "buy" )).toBe(100);
  });
});
