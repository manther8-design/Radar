import {
  calcTrendOdds,
  calcTrendOddsRaw,
  countWhipsaw,
  stabilizeTrendOdds,
  IDLE_TREND_ODDS,
  type TrendOddsState,
} from "@/lib/engine/trendOdds";
import type { FootprintCandle } from "@/lib/types/market";
import { IDLE_SMART_MONEY } from "@/lib/engine/smartMoney";
import { IDLE_PIVOT_LEVELS } from "@/lib/engine/pivotLevels";
import { IDLE_WAVE_VISION } from "@/lib/engine/waveVision";
import { IDLE_CRASH_CATCH } from "@/lib/engine/crashCatch";
import { IDLE_PRE_WAVE } from "@/lib/engine/preWave";

function candle(close: number, i: number): FootprintCandle {
  return {
    openTime: 1_700_000_000_000 + i * 60_000,
    closeTime: 1_700_000_000_000 + (i + 1) * 60_000,
    open: close - 0.2,
    high: close + 0.5,
    low: close - 0.5,
    close,
    volume: 1000,
    delta: 200,
    cumulativeDelta: i * 200,
    levels: new Map(),
    sortedPrices: [],
    tradeCount: 10,
    maxVolumeAtLevel: 100,
    complete: true,
    venueVolumes: {},
  };
}

describe("trendOdds", () => {
  it("sums up/down/chop to ~100", () => {
    const raw = calcTrendOddsRaw({
      smart: { ...IDLE_SMART_MONEY, side: "buy", readiness: 70, armed: true },
      pivot: { ...IDLE_PIVOT_LEVELS, bias: "buy", biasScore: 55, lean: "bullish", dwellBars: 4, progressK: 0.4 },
      vision: { ...IDLE_WAVE_VISION, bias: "bullish", biasScore: 60 },
    });
    expect(raw.upProb + raw.downProb + raw.chopProb).toBe(100);
    expect(raw.upProb).toBeGreaterThan(raw.downProb);
  });

  it("marks chop when engines disagree and tape whipsaws", () => {
    const zigzag: FootprintCandle[] = [];
    for (let i = 0; i < 14; i++) {
      zigzag.push(candle(100 + (i % 2 === 0 ? 2 : -2), i));
    }
    const raw = calcTrendOddsRaw({
      candles: zigzag,
      smart: { ...IDLE_SMART_MONEY, side: "buy", readiness: 50 },
      crash: { ...IDLE_CRASH_CATCH, side: "sell", risk: 55 },
      preWave: { ...IDLE_PRE_WAVE, side: "buy", readiness: 40 },
      vision: { ...IDLE_WAVE_VISION, bias: "range", biasScore: 20 },
    });
    expect(raw.chopProb).toBeGreaterThanOrEqual(30);
    expect(countWhipsaw(zigzag)).toBeGreaterThan(4);
  });

  it("hysteresis blocks mild flip from up to down", () => {
    const prev: TrendOddsState = {
      ...IDLE_TREND_ODDS,
      upProb: 58,
      downProb: 22,
      chopProb: 20,
      lean: "up",
      confidence: 70,
      leanLabel: "احتمال صعود 58%",
      edge: 36,
      summary: "up",
    };
    const mildDown = calcTrendOddsRaw({
      smart: { ...IDLE_SMART_MONEY, side: "sell", readiness: 45 },
      pivot: { ...IDLE_PIVOT_LEVELS, bias: "sell", biasScore: 40, lean: "bearish", progressK: 0.25, dwellBars: 1 },
    });
    const held = stabilizeTrendOdds(mildDown, prev);
    // Mild opposite should not flip unless FLIP_GAP met
    if (mildDown.downProb - mildDown.upProb < 22) {
      expect(held.lean).toBe("up");
      expect(held.sticky || held.lean === "up").toBe(true);
    }
  });

  it("flips when opposite edge clears FLIP_GAP and chop is low", () => {
    const prev: TrendOddsState = {
      ...IDLE_TREND_ODDS,
      upProb: 50,
      downProb: 30,
      chopProb: 20,
      lean: "up",
      confidence: 60,
      leanLabel: "up",
      edge: 20,
      summary: "up",
    };
    const strongDown = calcTrendOddsRaw({
      smart: { ...IDLE_SMART_MONEY, side: "sell", readiness: 85, armed: true },
      crash: { ...IDLE_CRASH_CATCH, side: "sell", risk: 80, armed: true },
      pivot: {
        ...IDLE_PIVOT_LEVELS,
        bias: "sell",
        biasScore: 78,
        lean: "bearish",
        progressK: 0.55,
        dwellBars: 6,
      },
      vision: { ...IDLE_WAVE_VISION, bias: "bearish", biasScore: 70 },
      preWave: { ...IDLE_PRE_WAVE, side: "sell", readiness: 70, armed: true },
    });
    const next = stabilizeTrendOdds(strongDown, prev);
    expect(strongDown.downProb).toBeGreaterThan(strongDown.upProb);
    expect(next.lean).toBe("down");
  });

  it("calcTrendOdds pipeline returns idle-friendly chop without engines", () => {
    const o = calcTrendOdds({});
    expect(o.upProb + o.downProb + o.chopProb).toBe(100);
    expect(o.lean).toBe("chop");
  });
});
