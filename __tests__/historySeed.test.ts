import {
  mergeSeedAndLive,
  parseBinanceSeedBars,
  seedBarsToCandles,
  WAVE_SEED_BARS,
} from "@/lib/engine/historySeed";
import type { FootprintCandle } from "@/lib/types/market";

function stubCandle(openTime: number, close = 100): FootprintCandle {
  return {
    openTime,
    closeTime: openTime + 60_000,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 10,
    delta: 1,
    cumulativeDelta: 1,
    levels: new Map(),
    sortedPrices: [],
    tradeCount: 1,
    maxVolumeAtLevel: 10,
    complete: true,
    venueVolumes: {},
  };
}

describe("historySeed", () => {
  it("parses Binance kline rows with open", () => {
    const rows = [[1_700_000_000_000, "100", "105", "99", "102", "12.5", 1_700_000_060_000, "1250"]];
    const bars = parseBinanceSeedBars(rows);
    expect(bars).toHaveLength(1);
    expect(bars[0]!.open).toBe(100);
    expect(bars[0]!.close).toBe(102);
    expect(bars[0]!.volume).toBe(12.5);
  });

  it("builds enough footprint stubs for wave engines", () => {
    const bars = Array.from({ length: WAVE_SEED_BARS }, (_, i) => ({
      time: 1_700_000_000_000 + i * 300_000,
      open: 100 + i * 0.1,
      high: 101 + i * 0.1,
      low: 99 + i * 0.1,
      close: 100.5 + i * 0.1,
      volume: 20 + i,
    }));
    const candles = seedBarsToCandles(bars, { tickSize: 0.1, timeframeMs: 300_000 });
    expect(candles.length).toBe(WAVE_SEED_BARS);
    expect(candles[0]!.complete).toBe(true);
    expect(candles[0]!.levels.size).toBeGreaterThan(0);
  });

  it("lets live candles win on openTime overlap", () => {
    const seed = [stubCandle(1000, 90), stubCandle(2000, 91)];
    const live = [stubCandle(2000, 99), stubCandle(3000, 100)];
    const merged = mergeSeedAndLive(seed, live);
    expect(merged.map((c) => c.openTime)).toEqual([1000, 2000, 3000]);
    expect(merged[1]!.close).toBe(99);
  });
});
