import { candlesNearPrice, mismatched, medianClose, withinTolerance } from "@/lib/engine/candleSanity";

const c = (close: number) => ({ close });

describe("candle sanity (other-symbol leak guard)", () => {
  it("drops BTC-like candles from an NVDA series", () => {
    const mixed = [c(43100), c(43250), c(181.2), c(182.4), c(183)];
    expect(candlesNearPrice(mixed, 182).map((x) => x.close)).toEqual([181.2, 182.4, 183]);
  });
  it("flags a series that belongs to another instrument", () => {
    expect(mismatched([c(43000), c(43500), c(44000)], 182)).toBe(true);
    expect(mismatched([c(180), c(181), c(185)], 182)).toBe(false);
  });
  it("is permissive when no reference price exists", () => {
    expect(candlesNearPrice([c(1), c(2)], null)).toHaveLength(2);
    expect(mismatched([c(43000)], undefined)).toBe(false);
    expect(withinTolerance(100, 0)).toBe(true);
  });
  it("median of recent closes", () => {
    expect(medianClose([c(1), c(3), c(2)])).toBe(2);
    expect(medianClose([])).toBeNull();
  });
});
