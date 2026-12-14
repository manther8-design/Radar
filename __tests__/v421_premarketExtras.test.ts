import { premarketExtras } from "@/lib/store/optionsHunterStore";

const pick = (symbol: string, score: number, direction: "UP" | "DOWN" | "FLAT" = "UP") =>
  ({ symbol, score, direction, gapPct: 2, relVol: 2, reasons: [], prevClose: 1, price: 1, priceAt: null, premarketVolume: 1 });

describe("v4.21 pre-market movers join the scan", () => {
  const pm = { date: "2026-12-14", picks: [pick("SPY", 80), pick("AVGO", 62), pick("MU", 50, "DOWN"), pick("COIN", 45), pick("PLTR", 40), pick("BA", 20), pick("SOFI", 70, "FLAT")] };
  it("adds the top 3 strong, directional movers that are not already watched", () => {
    expect(premarketExtras(["SPY", "QQQ"], pm, "2026-12-14")).toEqual(["AVGO", "MU", "COIN"]);
  });
  it("ignores yesterday's scan", () => {
    expect(premarketExtras(["SPY"], pm, "2026-12-15")).toEqual([]);
  });
});
