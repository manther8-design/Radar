import {
  calcPivotLevels,
  calcPivotFromCandles,
  scoreFromPivotProgress,
  countDwellBars,
  PIVOT_K,
} from "@/lib/engine/pivotLevels";
import type { FootprintCandle } from "@/lib/types/market";

function c(i: number, high: number, low: number, close: number): FootprintCandle {
  return {
    openTime: i * 60_000,
    closeTime: (i + 1) * 60_000,
    open: close,
    high,
    low,
    close,
    volume: 10,
    delta: 0,
    cumulativeDelta: 0,
    levels: new Map(),
    sortedPrices: [],
    tradeCount: 1,
    maxVolumeAtLevel: 10,
    complete: true,
    venueVolumes: {},
  };
}

describe("pivotLevels", () => {
  it("matches PP and fib-k bands from the equation sheet", () => {
    const H = 110;
    const L = 100;
    const C = 105;
    const r = calcPivotLevels(H, L, C, 108);
    expect(r.pp).toBeCloseTo((H + L + C) / 3, 10);
    for (let i = 0; i < PIVOT_K.length; i++) {
      const k = PIVOT_K[i]!;
      expect(r.resistances[i]!.level).toBeCloseTo(r.pp + k * (H - L), 10);
      expect(r.supports[i]!.level).toBeCloseTo(r.pp - k * (H - L), 10);
    }
    expect(r.bias).toBe("buy");
    expect(r.lean).toBe("bullish");
  });

  it("grows bearish score from PP toward support", () => {
    const H = 110;
    const L = 100;
    const C = 105;
    const pp = (H + L + C) / 3;
    const near = calcPivotLevels(H, L, C, pp - 0.3);
    const mid = calcPivotLevels(H, L, C, pp - 0.386 * (H - L) * 0.8);
    const deep = calcPivotLevels(H, L, C, pp - 0.618 * (H - L));
    expect(near.lean).toBe("bearish");
    expect(mid.biasScore).toBeGreaterThan(near.biasScore);
    expect(deep.biasScore).toBeGreaterThan(mid.biasScore);
    expect(near.leanLabel).toContain("هبوط");
  });

  it("grows bullish score from PP toward resistance", () => {
    const H = 110;
    const L = 100;
    const C = 105;
    const pp = (H + L + C) / 3;
    const near = calcPivotLevels(H, L, C, pp + 0.2);
    const atR = calcPivotLevels(H, L, C, pp + 0.386 * (H - L));
    expect(near.lean).toBe("bullish");
    expect(atR.biasScore).toBeGreaterThanOrEqual(near.biasScore);
    expect(scoreFromPivotProgress(0.386)).toBe(45);
    expect(scoreFromPivotProgress(0.618)).toBe(78);
  });

  it("boosts score when price dwells on the same side of PP", () => {
    const H = 110;
    const L = 100;
    const C = 105;
    const pp = (H + L + C) / 3;
    const px = pp + 0.25 * (H - L);
    const brief = Array.from({ length: 2 }, (_, i) => c(i, px + 0.1, px - 0.1, px));
    const long = Array.from({ length: 10 }, (_, i) => c(i, px + 0.1, px - 0.1, px));
    const a = calcPivotLevels(H, L, C, px, "t", { candles: brief });
    const b = calcPivotLevels(H, L, C, px, "t", { candles: long });
    expect(countDwellBars(long, pp, "buy")).toBe(10);
    expect(b.dwellBars).toBeGreaterThan(a.dwellBars);
    expect(b.biasScore).toBeGreaterThan(a.biasScore);
  });

  it("builds from candle history with narrative", () => {
    const candles: FootprintCandle[] = [];
    for (let i = 0; i < 30; i++) candles.push(c(i, 102 + i * 0.1, 98 + i * 0.1, 100 + i * 0.1));
    const r = calcPivotFromCandles(candles, { price: candles.at(-1)!.close });
    expect(r.pp).toBeGreaterThan(0);
    expect(r.resistances).toHaveLength(3);
    expect(r.supports).toHaveLength(3);
    expect(r.summary.length).toBeGreaterThan(10);
  });
});
