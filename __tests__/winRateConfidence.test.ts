import { wilsonLowerBound, confidenceAwareWeight } from "@/lib/engine/winRateConfidence";

describe("confidence-aware historical hit rate", () => {
  it("validates sample inputs", () => {
    expect(wilsonLowerBound(6, 10)).not.toBeNull();
    expect(wilsonLowerBound(11, 10)).toBeNull();
    expect(wilsonLowerBound(2, 0)).toBeNull();
  });
  it("is more conservative for smaller samples", () => {
    expect(wilsonLowerBound(60, 100)).toBeGreaterThan(wilsonLowerBound(6, 10)!);
  });
  it("keeps weighting neutral until eight resolved trades", () => {
    expect(confidenceAwareWeight(7, 0)).toBe(1);
    expect(confidenceAwareWeight(70, 30)).toBeLessThanOrEqual(1.25);
  });
});
