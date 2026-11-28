import { analyzeWatchBars, parseYahooChart } from "@/lib/engine/watchSnapshot";

describe("watchSnapshot", () => {
  it("parses Yahoo chart payloads into bars", () => {
    const json = {
      chart: {
        result: [
          {
            meta: {
              regularMarketPrice: 156.14,
              previousClose: 162.85,
              chartPreviousClose: 178.67,
              regularMarketChangePercent: -4.12,
            },
            timestamp: [1, 2, 3],
            indicators: {
              quote: [
                {
                  open: [100, 101, 102],
                  high: [101, 102, 106],
                  low: [99, 100, 101],
                  close: [100.5, 101.5, 105],
                  volume: [10, 11, 12],
                },
              ],
            },
          },
        ],
      },
    };
    const { bars, price, previousClose, changePct } = parseYahooChart(json);
    expect(bars).toHaveLength(3);
    expect(bars[0]!.time).toBe(1000);
    expect(price).toBe(156.14);
    // Must use session previousClose, not chartPreviousClose / first bar
    expect(previousClose).toBe(162.85);
    expect(changePct).toBeCloseTo(-4.12, 5);
  });

  it("scores warmup progress toward 60 bars", () => {
    const bars = Array.from({ length: 40 }, (_, i) => ({
      time: 1_700_000_000_000 + i * 300_000,
      open: 100 + i * 0.2,
      high: 101 + i * 0.2,
      low: 99 + i * 0.2,
      close: 100.5 + i * 0.2,
      volume: 1000,
    }));
    const card = analyzeWatchBars("NVDA", bars, {
      price: bars.at(-1)!.close,
      previousClose: 100,
      barMs: 300_000,
    });
    expect(card.symbol).toBe("NVDA");
    expect(card.barCount).toBe(39); // forming bar dropped
    expect(card.warmupPct).toBeGreaterThan(0);
    expect(card.warmupPct).toBeLessThanOrEqual(100);
  });

  it("caps warmup display at 60 even when Yahoo returns hundreds of bars", () => {
    const bars = Array.from({ length: 800 }, (_, i) => ({
      time: 1_700_000_000_000 + i * 300_000,
      open: 100 + i * 0.01,
      high: 101 + i * 0.01,
      low: 99 + i * 0.01,
      close: 100.5 + i * 0.01,
      volume: 1000,
    }));
    const card = analyzeWatchBars("TSLA", bars, {
      price: bars.at(-1)!.close,
      previousClose: 100,
      barMs: 300_000,
    });
    expect(card.barCount).toBe(60);
    expect(card.warmupPct).toBe(100);
    expect(card.situation.length).toBeGreaterThan(0);
    expect(card.situationPct).toBeGreaterThanOrEqual(0);
    expect(card.stateChips.length).toBeGreaterThanOrEqual(5);
    expect(card.upProb + card.downProb + card.chopProb).toBe(100);
  });
});

