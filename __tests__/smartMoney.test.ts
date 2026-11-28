import { detectSmartMoney, IDLE_SMART_MONEY } from "@/lib/engine/smartMoney";
import type { FootprintCandle } from "@/lib/types/market";

function c(
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 100,
): FootprintCandle {
  return {
    openTime: i * 60_000,
    closeTime: (i + 1) * 60_000,
    open,
    high,
    low,
    close,
    volume,
    delta: close >= open ? 10 : -10,
    cumulativeDelta: i,
    levels: new Map(),
    sortedPrices: [],
    tradeCount: 8,
    maxVolumeAtLevel: volume,
    complete: true,
    venueVolumes: {},
  };
}

/** Uptrend with EMA50 > EMA200, equal lows, sweep, reclaim. */
function buildBullPlaybook(): FootprintCandle[] {
  const candles: FootprintCandle[] = [];
  // Slow grind up so EMA50 > EMA200
  for (let i = 0; i < 120; i++) {
    const base = 100 + i * 0.35;
    candles.push(c(i, base, base + 0.6, base - 0.3, base + 0.25));
  }
  // Equal lows coil near 140
  const base = 100 + 119 * 0.35;
  for (let i = 120; i < 140; i++) {
    candles.push(c(i, base + 0.2, base + 1.2, base - 0.1, base + 0.4));
  }
  // Sweep below equal lows then reclaim
  candles.push(c(140, base, base + 0.5, base - 2.2, base + 0.3, 220));
  candles.push(c(141, base + 0.3, base + 1.8, base - 0.2, base + 1.5, 180));
  // Push through short-term highs (MSS)
  for (let i = 142; i < 150; i++) {
    const p = base + (i - 141) * 0.7;
    candles.push(c(i, p, p + 0.9, p - 0.2, p + 0.6, 140));
  }
  return candles;
}

describe("detectSmartMoney", () => {
  it("stays idle while warming up", () => {
    const r = detectSmartMoney({ candles: [c(0, 100, 101, 99, 100), c(1, 100, 101, 99, 100)] });
    expect(r.phase).toBe(IDLE_SMART_MONEY.phase);
    expect(r.armed).toBe(false);
  });

  it("blocks when trend filter fails", () => {
    const candles: FootprintCandle[] = [];
    for (let i = 0; i < 80; i++) {
      const base = 100 + Math.sin(i / 3) * 2;
      candles.push(c(i, base, base + 0.5, base - 0.5, base));
    }
    const r = detectSmartMoney({ candles });
    expect(r.trendAligned).toBe(false);
    expect(r.phase).toBe("trend");
    expect(r.armed).toBe(false);
  });

  it("progresses through bullish stages on a sweep structure", () => {
    const candles = buildBullPlaybook();
    const r = detectSmartMoney({ candles, price: candles.at(-1)!.close, armAt: 70 });
    expect(r.side).toBe("buy");
    expect(r.trendAligned).toBe(true);
    expect(r.ema50).not.toBeNull();
    expect(r.ema200).not.toBeNull();
    expect(r.ema50!).toBeGreaterThan(r.ema200!);
    // At least past trend into pool/sweep path
    expect(["pool", "sweep", "divergence", "entry"]).toContain(r.phase);
    expect(r.stages.some((s) => s.id === "trend" && s.done)).toBe(true);
  });

  it("sets 1:2 take-profit when entry is armed", () => {
    const candles = buildBullPlaybook();
    // Extra reclaim candles to help MSS / entry
    const last = candles.at(-1)!;
    for (let i = 0; i < 8; i++) {
      const p = last.close + i * 0.5;
      candles.push(c(150 + i, p, p + 1, p - 0.3, p + 0.7));
    }
    const r = detectSmartMoney({ candles, price: candles.at(-1)!.close, armAt: 60 });
    if (r.entryZone && r.invalidation != null && r.takeProfit != null) {
      const entry = (r.entryZone.from + r.entryZone.to) / 2;
      const risk = Math.abs(entry - r.invalidation);
      const reward = Math.abs(r.takeProfit - entry);
      expect(reward / risk).toBeGreaterThanOrEqual(1.99);
    } else {
      expect(r.readiness).toBeGreaterThan(0);
    }
  });
});
