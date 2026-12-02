/**
 * Phase 5.3 — Contract Memory.
 *
 * Records every opportunity at discovery with its initial conditions, then
 * keeps tracking outcomes (price at horizons, MFE/MAE, peak, time to peak,
 * drawdown) and a compact score history. Storage is pluggable with retention
 * limits so tick data never grows without bound.
 */
import type { HunterRow } from "./hunterEngine";

export const PERFORMANCE_HORIZONS = [
  { key: "1m", ms: 60_000 }, { key: "5m", ms: 5 * 60_000 }, { key: "15m", ms: 15 * 60_000 },
  { key: "30m", ms: 30 * 60_000 }, { key: "1h", ms: 3600_000 }, { key: "4h", ms: 4 * 3600_000 },
] as const;
export type HorizonKey = (typeof PERFORMANCE_HORIZONS)[number]["key"];

export interface ScorePoint {
  t: number; price: number | null; whale: number; early: number; acceleration: number; explosion: number;
  trap: number; quality: number; dataConfidence: number; volumeRatio5m: number; lifecycle: string; phase: string;
}

export interface MemoryRecord {
  contractId: string;
  underlying: string;
  right: "call" | "put";
  strike: number;
  expiration: string;
  firstDiscoveryAt: number;
  firstUnusualAt: number | null;
  initial: {
    premium: number; volume: number | null; openInterest: number | null; iv: number | null; spreadPct: number | null;
    delta: number | null; underlyingPrice: number | null; dte: number; otmPct: number | null;
    whale: number; early: number; acceleration: number; trap: number; quality: number; dataConfidence: number;
    volumeRatio5m: number; largeTrades15m: number; tradeLevel: boolean;
    /** Factor values (0..1) at discovery for calibration. */
    whaleFactors: Record<string, number>;
    earlyFactors: Record<string, number>;
  };
  performance: {
    horizons: Partial<Record<HorizonKey, number>>;
    priceAtClose: number | null;
    peakPremium: number;
    peakAt: number;
    troughPremium: number;
    /** % from initial premium. */
    mfePct: number;
    maePct: number;
    timeToPeakMs: number;
    drawdownFromPeakPct: number;
    lastPrice: number;
    lastAt: number;
    completed: boolean;
  };
  scoreHistory: ScorePoint[];
  lifecycleEvents: Array<{ at: number; from: string; to: string }>;
  dataSource: string;
}

export interface MemoryStorage {
  load(): MemoryRecord[];
  save(records: MemoryRecord[]): void;
}

export class InMemoryStorage implements MemoryStorage {
  private data: MemoryRecord[] = [];
  load() { return this.data.map((r) => structuredCloneSafe(r)); }
  save(records: MemoryRecord[]) { this.data = records.map((r) => structuredCloneSafe(r)); }
}

/** Browser localStorage storage (wrapped: storage can be unavailable or full). */
export class LocalStorageMemory implements MemoryStorage {
  constructor(private readonly key = "sof.contractMemory.v1") {}
  load(): MemoryRecord[] {
    try {
      const raw = globalThis.localStorage?.getItem(this.key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }
  save(records: MemoryRecord[]): void {
    const ls = globalThis.localStorage;
    if (!ls) return;
    // Stay well under the ~5 MB per-site quota (shared with every other key);
    // shrink score histories first, then drop the oldest contracts.
    let list = records;
    let points = 60;
    for (let attempt = 0; attempt < 8; attempt++) {
      const json = JSON.stringify(list);
      if (json.length <= LOCAL_MEMORY_BUDGET_CHARS) {
        try { ls.setItem(this.key, json); return; } catch { /* quota — shrink further */ }
      }
      if (points > 10) {
        points = Math.floor(points / 2);
        list = list.map((r) => ({ ...r, scoreHistory: r.scoreHistory.slice(-points) }));
      } else {
        list = [...list].sort((a, b) => b.firstDiscoveryAt - a.firstDiscoveryAt).slice(0, Math.floor(list.length / 2));
      }
    }
    try { ls.removeItem(this.key); } catch { /* ignore */ }
  }
}

/** ~1.5 MB of JSON per memory key. */
export const LOCAL_MEMORY_BUDGET_CHARS = 1_500_000;

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export interface RetentionPolicy {
  maxRecords: number;
  maxAgeMs: number;
  maxScorePoints: number;
  /** Minimum spacing between stored score points per record. */
  scoreIntervalMs: number;
  /** Stop tracking outcomes after this long. */
  trackingWindowMs: number;
}

export const DEFAULT_RETENTION: RetentionPolicy = {
  maxRecords: 400, maxAgeMs: 45 * 86_400_000, maxScorePoints: 60, scoreIntervalMs: 60_000, trackingWindowMs: 8 * 3600_000,
};

const factorMap = (factors: { name: string; value: number; available: boolean }[]) =>
  Object.fromEntries(factors.map((f) => [f.name, f.available ? Math.round(f.value * 1000) / 1000 : -1]));

export class ContractMemory {
  private records = new Map<string, MemoryRecord>();
  private dirty = false;

  constructor(private readonly storage: MemoryStorage = new InMemoryStorage(), private readonly retention: RetentionPolicy = DEFAULT_RETENTION) {
    for (const r of storage.load()) this.records.set(r.contractId, r);
  }

  /** Should this row be remembered? Only real, unusual, non-demo activity. */
  static qualifies(row: HunterRow): boolean {
    return row.metrics.isUnusual && row.metrics.premium !== null && row.dataConfidence.label !== "DEMO" && row.dataConfidence.label !== "NO LIVE DATA";
  }

  observe(rows: HunterRow[], now: number, dataSource: string, closeTimestamp?: number): void {
    for (const row of rows) {
      let rec = this.records.get(row.contract.id);
      const price = row.metrics.premium;
      if (!rec) {
        if (!ContractMemory.qualifies(row) || price === null) continue;
        const m = row.metrics;
        rec = {
          contractId: row.contract.id, underlying: row.contract.underlying, right: row.contract.right, strike: row.contract.strike,
          expiration: row.contract.expiration, firstDiscoveryAt: now, firstUnusualAt: m.minutesSinceUnusual !== null ? now - m.minutesSinceUnusual * 60_000 : now,
          initial: {
            premium: price, volume: m.dayVolume, openInterest: m.openInterest, iv: m.iv, spreadPct: m.spreadPct, delta: m.delta,
            underlyingPrice: m.underlyingPrice, dte: m.dte, otmPct: m.otmPct, whale: row.whale.score, early: row.early.score,
            acceleration: row.acceleration.score, trap: row.trap.score, quality: row.quality.score, dataConfidence: row.dataConfidence.score,
            volumeRatio5m: m.volumeRatio5m, largeTrades15m: m.largeTrades15m, tradeLevel: m.tradeLevel,
            whaleFactors: factorMap(row.whale.factors), earlyFactors: factorMap(row.early.factors),
          },
          performance: { horizons: {}, priceAtClose: null, peakPremium: price, peakAt: now, troughPremium: price, mfePct: 0, maePct: 0, timeToPeakMs: 0, drawdownFromPeakPct: 0, lastPrice: price, lastAt: now, completed: false },
          scoreHistory: [], lifecycleEvents: [], dataSource,
        };
        this.records.set(rec.contractId, rec);
        this.dirty = true;
      }
      if (rec.performance.completed || price === null || now < rec.performance.lastAt) continue;
      this.updatePerformance(rec, price, now, closeTimestamp);
      const last = rec.scoreHistory[rec.scoreHistory.length - 1];
      if (!last || now - last.t >= this.retention.scoreIntervalMs) {
        rec.scoreHistory.push({
          t: now, price, whale: row.whale.score, early: row.early.score, acceleration: row.acceleration.score, explosion: row.explosion.score,
          trap: row.trap.score, quality: row.quality.score, dataConfidence: row.dataConfidence.score, volumeRatio5m: Math.round(row.metrics.volumeRatio5m * 100) / 100,
          lifecycle: row.lifecycle, phase: row.phase,
        });
        if (rec.scoreHistory.length > this.retention.maxScorePoints) rec.scoreHistory.shift();
      }
      if (row.lastTransition) rec.lifecycleEvents.push({ at: row.lastTransition.at, from: row.lastTransition.from, to: row.lastTransition.to });
      this.dirty = true;
    }
  }

  private updatePerformance(rec: MemoryRecord, price: number, now: number, closeTimestamp?: number): void {
    const p = rec.performance, base = rec.initial.premium, start = rec.firstDiscoveryAt;
    // Horizon prices: first observation at/after each horizon (recorded once).
    for (const h of PERFORMANCE_HORIZONS) if (p.horizons[h.key] === undefined && now - start >= h.ms) p.horizons[h.key] = price;
    if (price > p.peakPremium) { p.peakPremium = price; p.peakAt = now; }
    p.troughPremium = Math.min(p.troughPremium, price);
    p.mfePct = (p.peakPremium / base - 1) * 100;
    p.maePct = (p.troughPremium / base - 1) * 100;
    p.timeToPeakMs = p.peakAt - start;
    p.drawdownFromPeakPct = (price / p.peakPremium - 1) * 100;
    p.lastPrice = price;
    p.lastAt = now;
    if (closeTimestamp && now >= closeTimestamp && p.priceAtClose === null) p.priceAtClose = price;
    if (now - start >= this.retention.trackingWindowMs) p.completed = true;
  }

  enforceRetention(now: number): void {
    for (const [id, r] of this.records) if (now - r.firstDiscoveryAt > this.retention.maxAgeMs) this.records.delete(id);
    if (this.records.size > this.retention.maxRecords) {
      const sorted = [...this.records.values()].sort((a, b) => a.firstDiscoveryAt - b.firstDiscoveryAt);
      for (const r of sorted.slice(0, this.records.size - this.retention.maxRecords)) this.records.delete(r.contractId);
    }
    this.dirty = true;
  }

  flush(): void {
    if (!this.dirty) return;
    this.storage.save([...this.records.values()]);
    this.dirty = false;
  }

  all(): MemoryRecord[] { return [...this.records.values()]; }
  get(id: string): MemoryRecord | undefined { return this.records.get(id); }
  clear(): void { this.records.clear(); this.dirty = true; this.flush(); }
}
