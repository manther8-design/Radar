/**
 * Phase 4.2 — Incremental multi-window order-flow aggregation.
 *
 * Trades are bucketed per second in a ring buffer. Each window keeps running
 * sums for the current and the immediately preceding window of equal length,
 * updated incrementally as seconds roll — no full recomputation per tick.
 */
export const FLOW_WINDOWS_SEC = [5, 15, 30, 60, 180, 300, 900] as const;

const F = {
  buyVol: 0, sellVol: 1, neutralVol: 2, unknownVol: 3, trades: 4, buyTrades: 5, sellTrades: 6,
  notional: 7, largeBuy: 8, largeSell: 9, largeTrades: 10, buyNotional: 11, sellNotional: 12,
} as const;
const FIELD_COUNT = 13;

export type FlowSide = "buy" | "sell" | "neutral" | "unknown";

export interface FlowWindowStats {
  windowSec: number;
  buyVolume: number;
  sellVolume: number;
  neutralVolume: number;
  unknownVolume: number;
  totalVolume: number;
  delta: number;
  /** Buy share of side-attributed volume, 0..100 (50 when none). */
  buyRatio: number;
  /** (buy - sell) / (buy + sell), -1..1. */
  imbalance: number;
  trades: number;
  buyTrades: number;
  sellTrades: number;
  largeTrades: number;
  largeBuys: number;
  largeSells: number;
  notional: number;
  buyNotional: number;
  sellNotional: number;
  tradesPerSecond: number;
  volumePerSecond: number;
  buyTradesPerSecond: number;
  sellTradesPerSecond: number;
  /** Delta per second over this window (delta velocity). */
  deltaVelocity: number;
  prevDelta: number;
  prevBuyVolume: number;
  prevSellVolume: number;
  prevVolume: number;
  prevTrades: number;
  deltaChange: number;
  /** Change in delta velocity vs previous window, per second. */
  deltaAcceleration: number;
  open: number;
  close: number;
  high: number;
  low: number;
  priceChangePct: number;
  rangePct: number;
  /** True once the ring has observed at least this window's duration. */
  warm: boolean;
}

interface WindowSums {
  sec: number;
  cur: Float64Array;
  prev: Float64Array;
}

export class MultiWindowFlow {
  private readonly windows: number[];
  private readonly capacity: number;
  private readonly ring: Float64Array[];
  private readonly px: Float64Array[]; // [open, high, low, close] per second (0 = empty)
  private sums: WindowSums[];
  private headSec = -1;
  private firstSec = -1;

  constructor(windows: readonly number[] = FLOW_WINDOWS_SEC) {
    this.windows = [...new Set(windows)].filter((w) => w > 0).sort((a, b) => a - b);
    const maxW = this.windows[this.windows.length - 1] ?? 60;
    this.capacity = maxW * 2 + 2;
    this.ring = Array.from({ length: this.capacity }, () => new Float64Array(FIELD_COUNT));
    this.px = Array.from({ length: this.capacity }, () => new Float64Array(4));
    this.sums = this.windows.map((sec) => ({ sec, cur: new Float64Array(FIELD_COUNT), prev: new Float64Array(FIELD_COUNT) }));
  }

  reset(): void {
    this.ring.forEach((b) => b.fill(0));
    this.px.forEach((b) => b.fill(0));
    this.sums.forEach((s) => { s.cur.fill(0); s.prev.fill(0); });
    this.headSec = -1;
    this.firstSec = -1;
  }

  private idx(sec: number): number {
    return ((sec % this.capacity) + this.capacity) % this.capacity;
  }

  /** Roll the ring forward to `sec`, moving buckets between current/previous window sums. */
  advanceTo(timestampMs: number): void {
    const sec = Math.floor(timestampMs / 1000);
    if (this.headSec < 0) {
      this.headSec = sec;
      this.firstSec = sec;
      return;
    }
    if (sec <= this.headSec) return;
    if (sec - this.headSec >= this.capacity) {
      // Gap longer than the ring: everything has expired.
      const first = this.firstSec;
      this.reset();
      this.headSec = sec;
      this.firstSec = first;
      return;
    }
    for (let s = this.headSec + 1; s <= sec; s++) {
      for (const w of this.sums) {
        const leavingCur = this.ring[this.idx(s - w.sec)];
        const leavingPrev = this.ring[this.idx(s - 2 * w.sec)];
        for (let f = 0; f < FIELD_COUNT; f++) {
          w.cur[f] -= leavingCur[f];
          w.prev[f] += leavingCur[f] - leavingPrev[f];
        }
      }
      // Slot for second s may still hold data from s - capacity; it is fully out of every window now.
      this.ring[this.idx(s)].fill(0);
      this.px[this.idx(s)].fill(0);
    }
    this.headSec = sec;
  }

  add(timestampMs: number, side: FlowSide, size: number, price: number, large = false): void {
    if (!(size > 0) || !(price > 0)) return;
    const sec = Math.floor(timestampMs / 1000);
    this.advanceTo(timestampMs);
    // Late prints older than the head second are attributed to the head bucket
    // (cannot be re-inserted into already-rolled sums without full recompute).
    const target = this.idx(Math.max(sec, this.headSec));
    const delta = new Float64Array(FIELD_COUNT);
    const notional = size * price;
    delta[F.trades] = 1;
    delta[F.notional] = notional;
    if (side === "buy") { delta[F.buyVol] = size; delta[F.buyTrades] = 1; delta[F.buyNotional] = notional; if (large) delta[F.largeBuy] = 1; }
    else if (side === "sell") { delta[F.sellVol] = size; delta[F.sellTrades] = 1; delta[F.sellNotional] = notional; if (large) delta[F.largeSell] = 1; }
    else if (side === "neutral") delta[F.neutralVol] = size;
    else delta[F.unknownVol] = size;
    if (large) delta[F.largeTrades] = 1;
    const b = this.ring[target];
    for (let f = 0; f < FIELD_COUNT; f++) b[f] += delta[f];
    for (const w of this.sums) for (let f = 0; f < FIELD_COUNT; f++) w.cur[f] += delta[f];
    const p = this.px[target];
    if (p[0] === 0) { p[0] = price; p[1] = price; p[2] = price; }
    p[1] = Math.max(p[1], price);
    p[2] = Math.min(p[2], price);
    p[3] = price;
  }

  /** Price path over the last `sec` seconds ending at head (scan; call at UI cadence). */
  private priceRange(sec: number): { open: number; close: number; high: number; low: number } {
    let open = 0, close = 0, high = 0, low = Infinity;
    for (let s = this.headSec - sec + 1; s <= this.headSec; s++) {
      const p = this.px[this.idx(s)];
      if (p[0] === 0) continue;
      if (open === 0) open = p[0];
      close = p[3];
      high = Math.max(high, p[1]);
      low = Math.min(low, p[2]);
    }
    if (open === 0) {
      // No print inside window: use the last known close before it as a flat reference.
      for (let s = this.headSec - sec; s > this.headSec - this.capacity + 1; s--) {
        const p = this.px[this.idx(s)];
        if (p[0] !== 0) return { open: p[3], close: p[3], high: p[3], low: p[3] };
      }
      return { open: 0, close: 0, high: 0, low: 0 };
    }
    return { open, close, high, low: Number.isFinite(low) ? low : 0 };
  }

  window(windowSec: number, nowMs?: number): FlowWindowStats {
    if (nowMs !== undefined) this.advanceTo(nowMs);
    const w = this.sums.find((x) => x.sec === windowSec);
    if (!w) throw new Error(`Window ${windowSec}s not configured`);
    const c = w.cur, p = w.prev;
    const buy = c[F.buyVol], sell = c[F.sellVol];
    const total = buy + sell + c[F.neutralVol] + c[F.unknownVol];
    const delta = buy - sell;
    const prevDelta = p[F.buyVol] - p[F.sellVol];
    const vel = delta / windowSec;
    const prevVel = prevDelta / windowSec;
    const range = this.priceRange(windowSec);
    const classified = buy + sell;
    return {
      windowSec,
      buyVolume: buy,
      sellVolume: sell,
      neutralVolume: c[F.neutralVol],
      unknownVolume: c[F.unknownVol],
      totalVolume: total,
      delta,
      buyRatio: classified > 0 ? (buy / classified) * 100 : 50,
      imbalance: classified > 0 ? delta / classified : 0,
      trades: c[F.trades],
      buyTrades: c[F.buyTrades],
      sellTrades: c[F.sellTrades],
      largeTrades: c[F.largeTrades],
      largeBuys: c[F.largeBuy],
      largeSells: c[F.largeSell],
      notional: c[F.notional],
      buyNotional: c[F.buyNotional],
      sellNotional: c[F.sellNotional],
      tradesPerSecond: c[F.trades] / windowSec,
      volumePerSecond: total / windowSec,
      buyTradesPerSecond: c[F.buyTrades] / windowSec,
      sellTradesPerSecond: c[F.sellTrades] / windowSec,
      deltaVelocity: vel,
      prevDelta,
      prevBuyVolume: p[F.buyVol],
      prevSellVolume: p[F.sellVol],
      prevVolume: p[F.buyVol] + p[F.sellVol] + p[F.neutralVol] + p[F.unknownVol],
      prevTrades: p[F.trades],
      deltaChange: delta - prevDelta,
      deltaAcceleration: (vel - prevVel) / windowSec,
      ...range,
      priceChangePct: range.open > 0 ? (range.close / range.open - 1) * 100 : 0,
      rangePct: range.low > 0 ? (range.high / range.low - 1) * 100 : 0,
      warm: this.firstSec >= 0 && this.headSec - this.firstSec + 1 >= windowSec,
    };
  }

  all(nowMs?: number): Record<number, FlowWindowStats> {
    if (nowMs !== undefined) this.advanceTo(nowMs);
    const out: Record<number, FlowWindowStats> = {};
    for (const w of this.windows) out[w] = this.window(w);
    return out;
  }

  get configuredWindows(): readonly number[] {
    return this.windows;
  }
}
