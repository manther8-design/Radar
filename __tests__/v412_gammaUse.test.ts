import { gammaZone, gexAdjust, type GexLevels } from "@/lib/options/gex";
import { FEATURES, VALUE_AR } from "@/lib/options/learning";

const g = (over: Partial<GexLevels> = {}): GexLevels => ({ underlying: "NVDA", spot: 133, netGex: 1, callWall: 140, putWall: 130, flip: 131, regime: "POSITIVE", strikes: 40, at: 0, ...over });

describe("v4.12 zero gamma in decisions", () => {
  it("zone follows price vs flip, falls back to regime when no flip", () => {
    expect(gammaZone(g(), 130)).toBe("neg");
    expect(gammaZone(g(), 133)).toBe("pos");
    expect(gammaZone(g({ flip: null, regime: "NEGATIVE" }), 133)).toBe("neg");
    expect(gammaZone(null, 133)).toBe("na");
  });
  it("negative gamma is direction-neutral (v4.19: no built-in put tilt)", () => {
    expect(gexAdjust(g(), "put", 130).adjust).toBe(0);
    expect(gexAdjust(g(), "call", 130).adjust).toBe(0);
  });
  it("positive gamma penalises an idea pressing into its wall", () => {
    expect(gexAdjust(g(), "call", 139.5).adjust).toBe(-8);
    expect(gexAdjust(g({ flip: 120 }), "put", 130.5).adjust).toBe(-8);
    expect(gexAdjust(g(), "call", 134).adjust).toBe(0);
  });
  it("learner gets a gamma feature with Arabic labels", () => {
    const f = FEATURES.find(([n]) => n === "gamma")!;
    expect(f[1]({ gamma: "neg" } as never)).toBe("neg");
    expect(f[1]({} as never)).toBe("na");
    expect(VALUE_AR("put·neg")).toBe("بوت·تحت الزيرو جاما");
    expect(VALUE_AR("pos")).toBe("فوق الزيرو جاما");
  });
});
