import { calcHtfBias, htfAllows, resampleCandles } from "@/lib/engine/htfBias";
import { calcVolSessionFilter, isUsCashOpenRisk } from "@/lib/engine/volSessionFilter";
import { applyQualityGate, calcQualityGate } from "@/lib/engine/qualityGate";
import {
  engineStatsFromHistory,
  recordSignal,
  resolveOpenSignals,
  weightForSource,
  type TrackedSignal,
} from "@/lib/engine/signalOutcomes";
import type { ArbiterDecision } from "@/lib/engine/waveArbiter";
import type { FootprintCandle } from "@/lib/types/market";

function c(
  i: number,
  close: number,
  opts?: { high?: number; low?: number; open?: number; volume?: number },
): FootprintCandle {
  const open = opts?.open ?? close;
  const high = opts?.high ?? close + 0.5;
  const low = opts?.low ?? close - 0.5;
  return {
    openTime: i * 60_000,
    closeTime: (i + 1) * 60_000,
    open,
    high,
    low,
    close,
    volume: opts?.volume ?? 100,
    delta: 0,
    cumulativeDelta: 0,
    levels: new Map(),
    sortedPrices: [],
    tradeCount: 5,
    maxVolumeAtLevel: 0,
    complete: true,
    venueVolumes: {},
  };
}

function upTrend(n = 80): FootprintCandle[] {
  const out: FootprintCandle[] = [];
  for (let i = 0; i < n; i++) {
    const close = 100 + i * 0.35;
    out.push(c(i, close, { high: close + 0.4, low: close - 0.2, volume: 120 }));
  }
  return out;
}

function downTrend(n = 80): FootprintCandle[] {
  const out: FootprintCandle[] = [];
  for (let i = 0; i < n; i++) {
    const close = 140 - i * 0.35;
    out.push(c(i, close, { high: close + 0.2, low: close - 0.4, volume: 120 }));
  }
  return out;
}

describe("htfBias", () => {
  it("resamples 1m into fewer 15m buckets", () => {
    const candles = upTrend(60);
    const r = resampleCandles(candles, "15m");
    expect(r.length).toBeLessThan(candles.length);
    expect(r.length).toBeGreaterThanOrEqual(3);
  });

  it("leans buy on a clear uptrend", () => {
    const htf = calcHtfBias(upTrend(120));
    expect(["buy", "wait"]).toContain(htf.confirm);
    if (htf.confirm === "buy") expect(htfAllows("buy", htf, true)).toBe(true);
  });

  it("blocks opposite side in strict mode when HTF confirms", () => {
    const forced = calcHtfBias(upTrend(120));
    const htf = { ...forced, confirm: "buy" as const, aligned: true };
    expect(htfAllows("sell", htf, true)).toBe(false);
    expect(htfAllows("buy", htf, true)).toBe(true);
    expect(htfAllows("buy", { ...htf, confirm: "wait" }, true)).toBe(false);
  });

  it("leans sell on a clear downtrend when enough bars", () => {
    const htf = calcHtfBias(downTrend(120));
    expect(["sell", "wait"]).toContain(htf.confirm);
  });
});

describe("volSessionFilter", () => {
  it("flags US cash open risk window", () => {
    // Monday 14:35 UTC
    const t = Date.UTC(2026, 2, 16, 14, 35, 0);
    expect(isUsCashOpenRisk(t)).toBe(true);
    const later = Date.UTC(2026, 2, 16, 16, 0, 0);
    expect(isUsCashOpenRisk(later)).toBe(false);
  });

  it("blocks on elevated ATR vs median", () => {
    const candles: FootprintCandle[] = [];
    for (let i = 0; i < 30; i++) {
      candles.push(c(i, 100, { high: 100.2, low: 99.8, volume: 80 }));
    }
    // last bar violently wide
    candles.push(c(30, 100, { high: 104, low: 96, volume: 400 }));
    const v = calcVolSessionFilter({
      candles,
      now: Date.UTC(2026, 2, 16, 18, 0, 0),
      marketType: "stocks",
    });
    expect(v.elevated).toBe(true);
    expect(v.block).toBe(true);
  });
});

describe("qualityGate", () => {
  it("forces WAIT when HTF disagrees with discretionary buy", () => {
    const gate = calcQualityGate({
      candles: downTrend(120),
      now: Date.UTC(2026, 2, 16, 18, 0, 0),
      marketType: "stocks",
      engineStats: [],
    });
    const decision: ArbiterDecision = {
      bias: "buy",
      confidence: 70,
      source: "preWave",
      title: "pre",
      detail: "test",
      conflict: false,
      suppressed: [],
    };
    const out = applyQualityGate(decision, {
      ...gate,
      htf: { ...gate.htf, confirm: "sell", aligned: true, summary: "HTF sell" },
      vol: { ...gate.vol, block: false },
      blockDiscretionary: true,
    });
    expect(out.bias).toBe("wait");
  });

  it("lets crashCatch through vol block with reduced confidence on HTF clash", () => {
    const gate = calcQualityGate({
      candles: upTrend(40),
      now: Date.UTC(2026, 2, 16, 14, 35, 0),
      marketType: "stocks",
      engineStats: [],
    });
    const decision: ArbiterDecision = {
      bias: "sell",
      confidence: 80,
      source: "crashCatch",
      title: "crash",
      detail: "dump",
      conflict: false,
      suppressed: [],
    };
    const out = applyQualityGate(decision, {
      ...gate,
      vol: { ...gate.vol, block: true, elevated: true, reason: "ATR" },
      htf: { ...gate.htf, confirm: "buy", aligned: true, summary: "HTF buy" },
    });
    expect(out.bias).toBe("sell");
    expect(out.confidence).toBeLessThan(80);
  });
});

describe("signalOutcomes", () => {
  const mem: { rows: TrackedSignal[] } = { rows: [] };

  beforeEach(() => {
    mem.rows = [];
    const store: Storage = {
      get length() {
        return 1;
      },
      clear() {
        mem.rows = [];
      },
      getItem() {
        return JSON.stringify(mem.rows);
      },
      key() {
        return null;
      },
      removeItem() {
        mem.rows = [];
      },
      setItem(_k, v) {
        mem.rows = JSON.parse(v) as TrackedSignal[];
      },
    };
    Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  });

  it("records and resolves a winning buy", () => {
    const row = recordSignal({
      symbol: "NVDA",
      side: "buy",
      source: "smartMoney",
      entryPrice: 100,
      now: 1_000,
      horizonMs: 60_000,
    });
    expect(row?.resolved).toBe(false);
    resolveOpenSignals({ symbol: "NVDA", price: 100.5, now: 2_000 });
    const stats = engineStatsFromHistory();
    const sm = stats.find((s) => s.source === "smartMoney");
    expect(sm?.wins).toBe(1);
    expect(weightForSource("smartMoney")).toBe(1); // <5 decided → neutral
  });
});
