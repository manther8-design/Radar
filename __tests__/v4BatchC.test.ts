import { runWalkForwardBacktest40, validateWeightsOutOfSample } from "@/lib/engine/backtest40";
import { analyzePatternMemory } from "@/lib/engine/v4/patternMemory";
import { analyzeNewsCatalysts, classifyHeadline } from "@/lib/engine/v4/newsCatalyst";
import { DEFAULT_WEIGHTS_40 } from "@/lib/engine/opportunity40";
import { useRadar40Store } from "@/lib/store/radar40Store";
import type { SeedBar } from "@/lib/engine/historySeed";

function makeCyclicBars(n = 180): SeedBar[] {
  const out: SeedBar[] = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const cycle = Math.sin(i * 0.28);
    const drift = cycle > 0.35 ? 0.012 : cycle < -0.35 ? -0.009 : 0.001;
    const vol = Math.abs(cycle) > 0.5 ? 2_200_000 : 1_000_000;
    const open = px;
    const close = Math.max(5, open * (1 + drift));
    const high = Math.max(open, close) * 1.015;
    const low = Math.min(open, close) * 0.985;
    out.push({ time: 1_700_000_000_000 + i * 86_400_000, open, high, low, close, volume: vol });
    px = close;
  }
  return out;
}

describe("Batch C — Early Detection Benchmark & Out-of-Sample Validation (#20, #21)", () => {
  it("computes MFE, MAE, Avg R, Sharpe, Early Detection Score, Weekday & 5-engine ablation", () => {
    const bars = makeCyclicBars(180);
    const rep = runWalkForwardBacktest40("NVDA", bars, { minScore: 55, holdBars: 5 });
    expect(rep.lookAheadBias).toContain("NONE");
    expect(rep.overall).toHaveProperty("avgMfePct");
    expect(rep.overall).toHaveProperty("avgMaePct");
    expect(rep.overall).toHaveProperty("avgR");
    expect(rep.overall).toHaveProperty("sharpeRatio");
    expect(rep.overall).toHaveProperty("earlyDetectionScore");
    expect(rep.overall.earlyDetectionScore).toBeGreaterThanOrEqual(0);
    expect(rep.overall.earlyDetectionScore).toBeLessThanOrEqual(100);
    expect(Object.keys(rep.ablation)).toEqual([
      "rvolOnly",
      "accumulationOnly",
      "absorptionOnly",
      "sweepOnly",
      "combined",
    ]);
    expect(Object.keys(rep.byWeekday)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);

    const oos = validateWeightsOutOfSample("NVDA", bars, {
      ...DEFAULT_WEIGHTS_40,
      accumulationDetection: 20,
      volumeAbnormality: 10,
    });
    expect(oos.inSampleBars).toBeGreaterThan(40);
    expect(oos.outOfSampleBars).toBeGreaterThan(20);
    expect(oos.verdictAr.length).toBeGreaterThan(10);
  });
});

describe("Batch C — Pattern Memory Engine (#26)", () => {
  it("finds de-clustered historical analogues and computes +3/+5/+10d forward stats", () => {
    const bars = makeCyclicBars(180);
    const rep = analyzePatternMemory("NVDA", bars, 20);
    expect(rep.available).toBe(true);
    expect(rep.matchesFound).toBeGreaterThanOrEqual(5);
    expect(rep.summaryAr).toContain("الحالة الحالية تشبه");
    expect(rep.disclaimerAr).toContain("ضماناً");
    expect(rep.topMatches.length).toBeGreaterThan(0);
  });
});

describe("Batch C — News & Catalyst Intelligence (#22)", () => {
  it("classifies earnings, dilution, FDA and analyst headlines with tone & 24h proximity", () => {
    const now = 1_700_100_000_000;
    const e = classifyHeadline(
      { title: "NVDA beats Q3 earnings and raises revenue guidance", publisher: "Reuters", publishedAtMs: now - 3_600_000 },
      now,
    );
    expect(e.category).toBe("EARNINGS");
    expect(e.tone).toBe("POSITIVE");
    expect(e.nearRecentActivity).toBe(true);

    const d = classifyHeadline(
      { title: "Company announces $500M secondary share offering dilution", publisher: "Bloomberg", publishedAtMs: now - 7_200_000 },
      now,
    );
    expect(d.category).toBe("OFFERING_DILUTION");
    expect(d.tone).toBe("NEGATIVE");

    const rep = analyzeNewsCatalysts(
      "NVDA",
      [
        { title: "NVDA beats Q3 earnings and raises guidance", publisher: "Reuters", publishedAtMs: now - 2_000_000 },
        { title: "Analyst upgrades NVDA with higher price target", publisher: "CNBC", publishedAtMs: now - 5_000_000 },
      ],
      now,
    );
    expect(rep.recentCatalystFound).toBe(true);
    expect(rep.dominantTone).toBe("POSITIVE");
    expect(rep.disclaimerAr).toContain("دون دليل");
  });
});

describe("Batch C — Adaptive Calibration Toggle & Version Rollback (#21)", () => {
  it("respects adaptiveEnabled toggle and supports 1-click rollback", () => {
    const store = useRadar40Store.getState();
    store.resetWeights();
    store.setAdaptiveEnabled(false);
    store.applyWeights({ ...DEFAULT_WEIGHTS_40, accumulationDetection: 25 }, "blocked");
    expect(useRadar40Store.getState().weights.accumulationDetection).toBe(DEFAULT_WEIGHTS_40.accumulationDetection);

    store.setAdaptiveEnabled(true);
    store.applyWeights({ ...DEFAULT_WEIGHTS_40, accumulationDetection: 22 }, "v2 test");
    expect(useRadar40Store.getState().weights.accumulationDetection).toBe(22);
    const latestId = useRadar40Store.getState().calibrationHistory[0]!.id;
    store.rollbackCalibration(latestId);
    expect(useRadar40Store.getState().weights.accumulationDetection).toBe(DEFAULT_WEIGHTS_40.accumulationDetection);
  });
});
