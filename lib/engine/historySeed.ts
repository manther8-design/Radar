// ============================================================
// HISTORY SEED — Convert exchange klines → FootprintCandle stubs
// so Pre-Wave / Crash / Vision don't wait for live warmup.
// ============================================================

import type { FootprintCandle, FootprintLevel, Timeframe } from "@/lib/types/market";

export interface SeedBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
}

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 86_400_000,
};

/** How many seeded bars wave / smart-money engines need (EMA200 + swings). */
export const WAVE_SEED_BARS = 220;

/** Parse Binance kline rows including open. */
export function parseBinanceSeedBars(rows: unknown[][]): SeedBar[] {
  return rows
    .map((r) => ({
      time: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
      quoteVolume: Number(r[7]),
    }))
    .filter(
      (k) =>
        Number.isFinite(k.time) &&
        Number.isFinite(k.open) &&
        k.high > 0 &&
        k.low > 0 &&
        k.volume >= 0,
    );
}

function syntheticLevel(price: number, volume: number, bull: boolean): FootprintLevel {
  const bid = bull ? volume * 0.35 : volume * 0.65;
  const ask = volume - bid;
  return {
    price,
    bidVolume: bid,
    askVolume: ask,
    totalVolume: volume,
    delta: ask - bid,
    tradeCount: Math.max(1, Math.round(volume)),
    buyTrades: bull ? 3 : 1,
    sellTrades: bull ? 1 : 3,
    maxTradeSize: volume,
    imbalance: "neutral",
    isHighVolume: false,
    zScore: 0,
  };
}

/** Approximate footprint candles from OHLC history (not real bid/ask prints). */
export function seedBarsToCandles(
  bars: SeedBar[],
  opts: { tickSize: number; timeframeMs: number },
): FootprintCandle[] {
  const tick = Math.max(opts.tickSize, 1e-8);
  let cumDelta = 0;
  return bars.map((b) => {
    const bull = b.close >= b.open;
    const delta = bull ? b.volume * 0.35 : -b.volume * 0.35;
    cumDelta += delta;
    const mid = Math.round(((b.high + b.low) / 2) / tick) * tick;
    const level = syntheticLevel(mid, Math.max(b.volume, tick), bull);
    const levels = new Map<number, FootprintLevel>([[mid, level]]);
    return {
      openTime: b.time,
      closeTime: b.time + opts.timeframeMs,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      delta,
      cumulativeDelta: cumDelta,
      levels,
      sortedPrices: [mid],
      tradeCount: Math.max(1, Math.round(b.volume)),
      maxVolumeAtLevel: b.volume,
      complete: true,
      venueVolumes: {},
    };
  });
}

/** Merge seed + live candles by openTime (live wins on overlap). */
export function mergeSeedAndLive(
  seed: FootprintCandle[],
  live: FootprintCandle[],
  maxCandles = 500,
): FootprintCandle[] {
  const map = new Map<number, FootprintCandle>();
  for (const c of seed) map.set(c.openTime, c);
  for (const c of live) map.set(c.openTime, c);
  return [...map.values()].sort((a, b) => a.openTime - b.openTime).slice(-maxCandles);
}
