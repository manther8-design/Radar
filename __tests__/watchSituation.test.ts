import { classifyWatchSituation, watchStateChips } from "@/lib/engine/watchSituation";

const base = {
  upProb: 40,
  downProb: 35,
  chopProb: 25,
  trendLean: "chop" as const,
  smartReadiness: 20,
  smartSide: "none" as const,
  smartArmed: false,
  crashRisk: 10,
  crashSide: "none" as const,
  preReadiness: 10,
  preSide: "none" as const,
  pivotBias: "wait" as const,
  pivotScore: 0,
  visionBias: "range" as const,
  visionScore: 20,
};

describe("watchSituation", () => {
  it("labels imminent up from crash", () => {
    const s = classifyWatchSituation({
      ...base,
      crashRisk: 72,
      crashSide: "buy",
      crashArmed: true,
      upProb: 55,
    });
    expect(s.label).toBe("صعود وشيك");
    expect(s.tone).toBe("buy");
    expect(s.pct).toBeGreaterThanOrEqual(55);
  });

  it("labels strong down from odds", () => {
    const s = classifyWatchSituation({
      ...base,
      trendLean: "down",
      upProb: 18,
      downProb: 64,
      chopProb: 18,
    });
    expect(s.label).toBe("هبوط قوي");
    expect(s.tone).toBe("sell");
    expect(s.pct).toBe(64);
  });

  it("labels chop when lean is chop", () => {
    const s = classifyWatchSituation({
      ...base,
      chopProb: 52,
      upProb: 24,
      downProb: 24,
    });
    expect(["تذبذب عالي", "استقرار عرضي"]).toContain(s.label);
    expect(s.tone).toBe("neutral");
  });

  it("builds abbreviated engine chips", () => {
    const chips = watchStateChips({
      smartReadiness: 61,
      smartSide: "buy",
      smartArmed: true,
      crashRisk: 20,
      crashSide: "none",
      preReadiness: 44,
      preSide: "buy",
      pivotScore: 50,
      pivotBias: "buy",
      visionScore: 55,
      visionBias: "bullish",
      upProb: 58,
      downProb: 22,
      chopProb: 20,
    });
    expect(chips.map((c) => c.key)).toEqual(["sm", "cr", "pre", "pp", "vi", "odds"]);
    expect(chips[0]!.text).toContain("SM 61%");
    expect(chips[0]!.text).toContain("⚡");
  });
});
