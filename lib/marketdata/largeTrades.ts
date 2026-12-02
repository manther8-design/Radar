/**
 * Phase 4.3 — Relative large-trade detection.
 *
 * "Large" is always relative to the instrument itself: rolling percentile,
 * median and mean of recent print sizes, plus share of recent per-minute
 * volume. A fixed share count is never used across symbols.
 */
export interface LargeTradeOptions {
  /** Number of recent prints kept for size statistics. */
  lookback: number;
  /** Prints needed before any print can be called large. */
  minSamples: number;
  /** Percentile threshold (0..100). */
  percentile: number;
  /** Also require size >= median × this. */
  medianMultiple: number;
  /** Optional absolute floor (shares / contracts). */
  minAbsoluteSize: number;
  /** Optional historical average print size (from a historical provider) used as an extra baseline. */
  historicalAvgSize?: number;
}

export const DEFAULT_LARGE_TRADE: LargeTradeOptions = {
  lookback: 500,
  minSamples: 30,
  percentile: 95,
  medianMultiple: 4,
  minAbsoluteSize: 1,
};

export interface LargeTradeAssessment {
  isLarge: boolean;
  /** Where this size ranks among recent prints, 0..100. */
  percentileRank: number;
  relativeToMedian: number;
  relativeToMean: number;
  relativeToHistorical: number | null;
  /** size / recent per-minute volume (0 when unknown). */
  shareOfMinuteVolume: number;
  median: number;
  mean: number;
  threshold: number;
  warm: boolean;
}

/** Ring of sizes plus a sorted mirror for O(log n) percentile lookups. */
export class RelativeSizeTracker {
  private ring: number[] = [];
  private sorted: number[] = [];
  private head = 0;
  private sum = 0;
  private readonly cfg: LargeTradeOptions;

  constructor(options: Partial<LargeTradeOptions> = {}) {
    this.cfg = { ...DEFAULT_LARGE_TRADE, ...options };
  }

  private static lowerBound(arr: number[], v: number): number {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  private static upperBound(arr: number[], v: number): number {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= v) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  get count(): number {
    return this.ring.length;
  }

  quantile(q: number): number {
    if (!this.sorted.length) return 0;
    const pos = Math.min(this.sorted.length - 1, Math.max(0, (q / 100) * (this.sorted.length - 1)));
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return this.sorted[lo] + (this.sorted[hi] - this.sorted[lo]) * (pos - lo);
  }

  /** Assess a print against prior prints (the print itself is NOT included), then record it. */
  assessAndRecord(size: number, minuteVolume = 0): LargeTradeAssessment {
    const a = this.assess(size, minuteVolume);
    this.record(size);
    return a;
  }

  assess(size: number, minuteVolume = 0): LargeTradeAssessment {
    const n = this.sorted.length;
    const median = this.quantile(50);
    const mean = n ? this.sum / n : 0;
    const pctThreshold = this.quantile(this.cfg.percentile);
    const threshold = Math.max(pctThreshold, median * this.cfg.medianMultiple, this.cfg.minAbsoluteSize);
    const below = RelativeSizeTracker.lowerBound(this.sorted, size);
    const atOrBelow = RelativeSizeTracker.upperBound(this.sorted, size);
    const percentileRank = n ? ((below + atOrBelow) / 2 / n) * 100 : 0;
    const warm = n >= this.cfg.minSamples;
    const hist = this.cfg.historicalAvgSize && this.cfg.historicalAvgSize > 0 ? size / this.cfg.historicalAvgSize : null;
    // Strictly greater than the percentile threshold: a print equal to the typical
    // size in a uniform tape is not large.
    const isLarge = warm && size >= threshold && size > pctThreshold && (hist === null || hist >= this.cfg.medianMultiple / 2);
    return {
      isLarge,
      percentileRank,
      relativeToMedian: median > 0 ? size / median : 0,
      relativeToMean: mean > 0 ? size / mean : 0,
      relativeToHistorical: hist,
      shareOfMinuteVolume: minuteVolume > 0 ? size / minuteVolume : 0,
      median,
      mean,
      threshold,
      warm,
    };
  }

  record(size: number): void {
    if (!(size > 0)) return;
    if (this.ring.length < this.cfg.lookback) {
      this.ring.push(size);
    } else {
      const old = this.ring[this.head];
      this.ring[this.head] = size;
      this.head = (this.head + 1) % this.cfg.lookback;
      this.sorted.splice(RelativeSizeTracker.lowerBound(this.sorted, old), 1);
      this.sum -= old;
    }
    this.sorted.splice(RelativeSizeTracker.lowerBound(this.sorted, size), 0, size);
    this.sum += size;
  }

  reset(): void {
    this.ring = [];
    this.sorted = [];
    this.head = 0;
    this.sum = 0;
  }
}

export interface LargePrintEvent {
  timestamp: number;
  size: number;
  price: number;
  side: "buy" | "sell" | "neutral" | "unknown";
}

export interface LargeClusterState {
  /** Large prints inside the cluster window. */
  count: number;
  buyCount: number;
  sellCount: number;
  /** ≥ minCount large prints inside the window. */
  isCluster: boolean;
  /** ≥ minCount large prints on the same side consecutively. */
  repeatedSameSide: "buy" | "sell" | null;
  /** Fastest gap between consecutive large prints in the window (ms). */
  fastestGapMs: number | null;
}

/** Tracks clustering / repetition of large prints. */
export class LargeTradeClusterTracker {
  private events: LargePrintEvent[] = [];

  constructor(private readonly windowMs = 60_000, private readonly minCount = 3) {}

  add(e: LargePrintEvent): void {
    this.events.push(e);
    this.prune(e.timestamp);
  }

  private prune(now: number): void {
    const cutoff = now - this.windowMs;
    while (this.events.length && this.events[0].timestamp < cutoff) this.events.shift();
  }

  state(now?: number): LargeClusterState {
    if (now !== undefined) this.prune(now);
    const ev = this.events;
    const buyCount = ev.filter((e) => e.side === "buy").length;
    const sellCount = ev.filter((e) => e.side === "sell").length;
    let run = 0, runSide: "buy" | "sell" | null = null, repeated: "buy" | "sell" | null = null;
    for (const e of ev) {
      if ((e.side === "buy" || e.side === "sell") && e.side === runSide) run++;
      else { runSide = e.side === "buy" || e.side === "sell" ? e.side : null; run = runSide ? 1 : 0; }
      if (run >= this.minCount) repeated = runSide;
    }
    let fastest: number | null = null;
    for (let i = 1; i < ev.length; i++) {
      const gap = ev[i].timestamp - ev[i - 1].timestamp;
      fastest = fastest === null ? gap : Math.min(fastest, gap);
    }
    return { count: ev.length, buyCount, sellCount, isCluster: ev.length >= this.minCount, repeatedSameSide: repeated, fastestGapMs: fastest };
  }

  recent(): readonly LargePrintEvent[] {
    return this.events;
  }

  reset(): void {
    this.events = [];
  }
}
