/**
 * Per-contract rolling state for the Cheap Options Whale Hunter.
 *
 * Two ingestion paths, never mixed for volume:
 *  - Trade-level: real option prints (side estimated from the contract's own
 *    quote when fresh, tick rule otherwise).
 *  - Snapshot-only: positive day-volume deltas between chain snapshots. These
 *    carry no side, no print size and no trade count; engines treat
 *    trade-level factors as unavailable in this mode.
 */
import { classifyAgainstQuote, TickRuleClassifier, type ClassificationMethod, type TradeSide } from "@/lib/marketdata/tradeClassifier";
import { RelativeSizeTracker } from "@/lib/marketdata/largeTrades";
import { daysToExpiration } from "./occ";
import type { OptionChainRow, OptionContractRef, OptionQuote, OptionTrade } from "./types";

/**
 * Snapshot-level side guess for a volume delta: where the latest print sits
 * inside the current bid/ask. Only when that print is new since the previous
 * snapshot and the quote is usable. Weak by design (confidence 0.4).
 */
export function estimateSnapshotSide(row: OptionChainRow, prevTradeAt: number | null): TradeSide {
  const lt = row.lastTrade, q = row.quote;
  if (!lt || !q || !(lt.price > 0)) return "unknown";
  if (prevTradeAt !== null && lt.timestamp <= prevTradeAt) return "unknown";
  const spread = q.ask - q.bid;
  if (!(spread > 0) || q.bid < 0) return "unknown";
  if (lt.price >= q.ask - spread * 0.25) return "buy";
  if (lt.price <= q.bid + spread * 0.25) return "sell";
  return "neutral";
}

export const OPTION_WINDOWS_SEC = [5, 15, 30, 60, 180, 300, 900, 1800, 3600] as const;

export interface OptEvent {
  t: number;
  size: number;
  price: number;
  side: TradeSide;
  method: ClassificationMethod;
  quoteConfidence: number;
  large: boolean;
  relToMedian: number;
  premium: number;
  fromTrades: boolean;
}

interface MinuteBucket { minute: number; volume: number; trades: number; premium: number; large: number }

export interface OptWindow {
  windowSec: number;
  volume: number;
  trades: number;
  premium: number;
  buyVolume: number;
  sellVolume: number;
  neutralVolume: number;
  unknownVolume: number;
  buyPremium: number;
  sellPremium: number;
  large: number;
  largeBuys: number;
  prevVolume: number;
  prevTrades: number;
  prevPremium: number;
  prevLarge: number;
  prevBuyVolume: number;
  prevSellVolume: number;
}

export interface IngestResult { accepted: boolean; reason?: "invalid" | "duplicate" | "stale"; event?: OptEvent }

export interface ContractStateOptions {
  /** Quote older than this cannot classify a print. */
  maxQuoteAgeMs: number;
  /** Minimum relative size for a print to count as "large" (in addition to percentile). */
  largeMedianMultiple: number;
  largePercentile: number;
  largeMinSamples: number;
}

const DEFAULTS: ContractStateOptions = { maxQuoteAgeMs: 5_000, largeMedianMultiple: 3, largePercentile: 90, largeMinSamples: 12 };

/** Shares per contract must be a positive finite number (adjusted contracts can be non-100). */
export function isValidMultiplier(m: unknown): m is number {
  return typeof m === "number" && Number.isFinite(m) && m > 0 && m <= 100_000;
}

/** Premium value of a print: contracts × price × multiplier. Throws on invalid inputs. */
export function premiumValue(contracts: number, price: number, multiplier: number): number {
  if (!isValidMultiplier(multiplier)) throw new Error("Invalid contract multiplier");
  if (!(contracts >= 0) || !(price >= 0)) throw new Error("Invalid contracts/price");
  return contracts * price * multiplier;
}

/** Minutes since 09:30 America/New_York for a timestamp (0 before the open). */
export function minutesSinceOpenET(ts: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(new Date(ts));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return Math.max(0, Math.min(390, h * 60 + m - 570));
}

export class ContractState {
  readonly contract: OptionContractRef;
  readonly firstSeenAt: number;
  lastUpdateAt: number;
  tradeLevel = false;
  tradeLevelSince: number | null = null;
  private readonly cfg: ContractStateOptions;
  private events: OptEvent[] = [];
  private minutes: MinuteBucket[] = [];
  private sizes: RelativeSizeTracker;
  private tick = new TickRuleClassifier();
  private seen = new Set<string>();
  private seenOrder: string[] = [];
  latestQuote: OptionQuote | null = null;
  private quoteHistory: Array<{ t: number; spreadPct: number; mid: number; bid: number; ask: number }> = [];
  latestChain: OptionChainRow | null = null;
  private prevDayVolume: number | null = null;
  private prevSnapshotTradeAt: number | null = null;
  initialDayVolume: number | null = null;
  private initialOpenMinutes = 0;
  private prices: Array<{ t: number; price: number }> = [];
  private ivs: Array<{ t: number; iv: number }> = [];
  /** First time unusual activity was flagged (set by the hunter). */
  firstUnusualAt: number | null = null;
  firstUnusualPrice: number | null = null;
  peakSinceUnusual = 0;
  peakAt: number | null = null;
  stats = { trades: 0, duplicates: 0, invalid: 0, snapshotVolumeEvents: 0 };

  constructor(contract: OptionContractRef, now: number, options: Partial<ContractStateOptions> = {}) {
    if (!isValidMultiplier(contract.multiplier)) throw new Error(`Invalid contract multiplier for ${contract.id}: ${contract.multiplier}`);
    this.contract = contract;
    this.firstSeenAt = now;
    this.lastUpdateAt = now;
    this.cfg = { ...DEFAULTS, ...options };
    this.sizes = new RelativeSizeTracker({ lookback: 300, minSamples: this.cfg.largeMinSamples, percentile: this.cfg.largePercentile, medianMultiple: this.cfg.largeMedianMultiple });
  }

  get multiplier(): number {
    return this.contract.multiplier;
  }

  private remember(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.seenOrder.push(key);
    if (this.seenOrder.length > 5000) this.seen.delete(this.seenOrder.shift()!);
    return true;
  }

  ingestQuote(q: OptionQuote): boolean {
    // Options may legitimately have bid 0 ("no bid"); ask must be positive and not crossed.
    if (!Number.isFinite(q.timestamp) || !(q.ask > 0) || !(q.bid >= 0) || q.bid > q.ask) return false;
    if (this.latestQuote && q.timestamp < this.latestQuote.timestamp) return false;
    this.latestQuote = q;
    const mid = (q.bid + q.ask) / 2;
    this.quoteHistory.push({ t: q.timestamp, spreadPct: mid > 0 ? ((q.ask - q.bid) / mid) * 100 : Infinity, mid, bid: q.bid, ask: q.ask });
    if (this.quoteHistory.length > 600) this.quoteHistory.shift();
    this.lastUpdateAt = Math.max(this.lastUpdateAt, q.timestamp);
    if (!this.tradeLevel && q.bid > 0) this.pushPrice(q.timestamp, mid);
    return true;
  }

  ingestTrade(tr: OptionTrade): IngestResult {
    if (!Number.isFinite(tr.timestamp) || tr.timestamp <= 0 || !(tr.price > 0) || !(tr.size > 0) || !Number.isFinite(tr.price)) {
      this.stats.invalid++;
      return { accepted: false, reason: "invalid" };
    }
    const key = tr.sequence !== undefined ? `s:${tr.sequence}` : `${tr.timestamp}|${tr.price}|${tr.size}|${tr.exchange ?? ""}`;
    if (!this.remember(key)) {
      this.stats.duplicates++;
      return { accepted: false, reason: "duplicate" };
    }
    if (!this.tradeLevel) {
      this.tradeLevel = true;
      this.tradeLevelSince = tr.timestamp;
      // Snapshot day-volume deltas from now on are re-delivered as real prints (possibly delayed);
      // remove them so the same contracts are not counted twice.
      this.events = this.events.filter((e) => {
        if (e.fromTrades || e.t < tr.timestamp) return true;
        const b = this.minutes.find((x) => x.minute === Math.floor(e.t / 60_000));
        if (b) { b.volume -= e.size; b.premium -= e.premium; }
        return false;
      });
      // Mid prices from snapshots after this point are replaced by trade prices.
      this.prices = this.prices.filter((p) => p.t < tr.timestamp);
    }
    const q = this.latestQuote;
    const quoteOk = q && q.timestamp <= tr.timestamp + 1_000 && tr.timestamp - q.timestamp <= this.cfg.maxQuoteAgeMs && q.ask > 0 && q.ask >= q.bid;
    let side: TradeSide, method: ClassificationMethod, quoteConfidence: number;
    if (quoteOk) {
      // With no bid, a print at/near the ask is still meaningful; at "bid" 0 is impossible.
      const c = classifyAgainstQuote(tr.price, { bid: q!.bid, ask: q!.ask });
      side = c.side; method = c.method; quoteConfidence = c.confidence;
      this.tick.observe(tr.price, c.side);
    } else {
      const c = this.tick.classify(tr.price);
      side = c.side; method = c.method; quoteConfidence = c.confidence;
    }
    const a = this.sizes.assessAndRecord(tr.size);
    const ev: OptEvent = {
      t: tr.timestamp, size: tr.size, price: tr.price, side, method, quoteConfidence,
      large: a.isLarge, relToMedian: a.relativeToMedian, premium: tr.price * tr.size * this.multiplier, fromTrades: true,
    };
    this.pushEvent(ev, true);
    this.pushPrice(tr.timestamp, tr.price);
    this.stats.trades++;
    this.lastUpdateAt = Math.max(this.lastUpdateAt, tr.timestamp);
    return { accepted: true, event: ev };
  }

  ingestChainRow(row: OptionChainRow): void {
    const t = row.timestamp;
    if (row.quote) this.ingestQuote(row.quote);
    if (row.impliedVolatility !== null && Number.isFinite(row.impliedVolatility) && row.impliedVolatility > 0) {
      this.ivs.push({ t, iv: row.impliedVolatility });
      if (this.ivs.length > 500) this.ivs.shift();
    }
    const dv = row.dayVolume;
    if (dv !== null && Number.isFinite(dv) && dv >= 0) {
      if (this.prevDayVolume === null) {
        this.initialDayVolume = dv;
        this.initialOpenMinutes = minutesSinceOpenET(t);
      } else if (dv < this.prevDayVolume) {
        // New session: day volume reset. No event; baseline continues from history.
      } else if (dv > this.prevDayVolume && !this.tradeLevel) {
        const vol = dv - this.prevDayVolume;
        const price = row.lastTrade?.price ?? (row.quote ? (row.quote.bid + row.quote.ask) / 2 : 0);
        if (price > 0) {
          const est = estimateSnapshotSide(row, this.prevSnapshotTradeAt);
          this.pushEvent({ t, size: vol, price, side: est, method: est === "unknown" ? "unknown" : "estimate", quoteConfidence: est === "unknown" ? 0 : 0.4, large: false, relToMedian: 0, premium: vol * price * this.multiplier, fromTrades: false }, false);
          this.stats.snapshotVolumeEvents++;
        }
      }
      this.prevDayVolume = dv;
      if (row.lastTrade) this.prevSnapshotTradeAt = row.lastTrade.timestamp;
    }
    if (!this.tradeLevel && row.lastTrade && row.lastTrade.price > 0) this.pushPrice(row.lastTrade.timestamp || t, row.lastTrade.price);
    this.latestChain = row;
    this.lastUpdateAt = Math.max(this.lastUpdateAt, t);
  }

  /** Events are kept sorted by time: delayed feeds deliver prints older than snapshot data already stored. */
  private pushEvent(ev: OptEvent, isTrade: boolean): void {
    const last = this.events[this.events.length - 1];
    if (!last || ev.t >= last.t) this.events.push(ev);
    else {
      let lo = 0, hi = this.events.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (this.events[mid].t <= ev.t) lo = mid + 1; else hi = mid; }
      this.events.splice(lo, 0, ev);
    }
    const newest = this.events[this.events.length - 1].t;
    while (this.events.length && (this.events[0].t < newest - 2 * 3600_000 || this.events.length > 20_000)) this.events.shift();
    const b = this.bucket(Math.floor(ev.t / 60_000));
    if (!b) return;
    b.volume += ev.size;
    b.premium += ev.premium;
    if (isTrade) b.trades++;
    if (ev.large) b.large++;
  }

  /** Minute bucket for `minute`, created in sorted position (null if older than the retained range). */
  private bucket(minute: number): MinuteBucket | null {
    const last = this.minutes[this.minutes.length - 1];
    if (!last || last.minute < minute) {
      const b = { minute, volume: 0, trades: 0, premium: 0, large: 0 };
      this.minutes.push(b);
      if (this.minutes.length > 480) this.minutes.shift();
      return b;
    }
    let lo = 0, hi = this.minutes.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.minutes[mid].minute < minute) lo = mid + 1; else hi = mid; }
    if (this.minutes[lo]?.minute === minute) return this.minutes[lo];
    if (lo === 0 && this.minutes.length >= 480) return null;
    const b = { minute, volume: 0, trades: 0, premium: 0, large: 0 };
    this.minutes.splice(lo, 0, b);
    return b;
  }

  private pushPrice(t: number, price: number): void {
    if (!(price > 0)) return;
    const last = this.prices[this.prices.length - 1];
    if (!last || t >= last.t) this.prices.push({ t, price });
    else {
      // Late (delayed-feed) print: insert in time order instead of dropping it.
      let lo = 0, hi = this.prices.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (this.prices[mid].t <= t) lo = mid + 1; else hi = mid; }
      this.prices.splice(lo, 0, { t, price });
    }
    if (this.prices.length > 3000) this.prices.shift();
    if (this.firstUnusualAt !== null && t >= this.firstUnusualAt && price > this.peakSinceUnusual) {
      this.peakSinceUnusual = price;
      this.peakAt = t;
    }
  }

  /** Timestamp of the newest real print (null in snapshot-only mode). */
  lastTradeAt(): number | null {
    for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i].fromTrades) return this.events[i].t;
    return null;
  }

  markUnusual(now: number): void {
    if (this.firstUnusualAt !== null) return;
    this.firstUnusualAt = now;
    this.firstUnusualPrice = this.currentPrice();
    this.peakSinceUnusual = this.firstUnusualPrice ?? 0;
    this.peakAt = now;
  }

  /** Last trade if fresh, else mid, else last trade. Null when nothing is known. */
  currentPrice(): number | null {
    const lt = this.prices[this.prices.length - 1];
    const q = this.latestQuote;
    if (q && q.bid > 0 && (!lt || q.timestamp > lt.t + 60_000)) return (q.bid + q.ask) / 2;
    return lt?.price ?? (q && q.ask > 0 ? (q.bid + q.ask) / 2 : null);
  }

  /** Price at or before t (null if unknown). */
  priceAt(t: number): number | null {
    let lo = 0, hi = this.prices.length - 1, ans: number | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.prices[mid].t <= t) { ans = this.prices[mid].price; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  firstPriceAfter(t: number): number | null {
    return this.prices.find((p) => p.t >= t)?.price ?? null;
  }

  priceSeries(): readonly { t: number; price: number }[] {
    return this.prices;
  }

  ivAt(t: number): number | null {
    let ans: number | null = null;
    for (const x of this.ivs) { if (x.t <= t) ans = x.iv; else break; }
    return ans;
  }

  currentIv(): number | null {
    return this.ivs[this.ivs.length - 1]?.iv ?? null;
  }

  spreadPctAt(t: number): number | null {
    let ans: number | null = null;
    for (const x of this.quoteHistory) { if (x.t <= t) ans = x.spreadPct; else break; }
    return ans;
  }

  recentEvents(sinceMs: number): OptEvent[] {
    const out: OptEvent[] = [];
    for (let i = this.events.length - 1; i >= 0 && this.events[i].t >= sinceMs; i--) out.push(this.events[i]);
    return out.reverse();
  }

  window(windowSec: number, now: number): OptWindow {
    const start = now - windowSec * 1000, prevStart = start - windowSec * 1000;
    const w: OptWindow = {
      windowSec, volume: 0, trades: 0, premium: 0, buyVolume: 0, sellVolume: 0, neutralVolume: 0, unknownVolume: 0,
      buyPremium: 0, sellPremium: 0, large: 0, largeBuys: 0, prevVolume: 0, prevTrades: 0, prevPremium: 0, prevLarge: 0,
      prevBuyVolume: 0, prevSellVolume: 0,
    };
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (e.t > now) continue;
      if (e.t <= prevStart) break;
      if (e.t > start) {
        w.volume += e.size; w.premium += e.premium;
        if (e.fromTrades) w.trades++;
        if (e.large) { w.large++; if (e.side === "buy") w.largeBuys++; }
        if (e.side === "buy") { w.buyVolume += e.size; w.buyPremium += e.premium; }
        else if (e.side === "sell") { w.sellVolume += e.size; w.sellPremium += e.premium; }
        else if (e.side === "neutral") w.neutralVolume += e.size;
        else w.unknownVolume += e.size;
      } else {
        w.prevVolume += e.size; w.prevPremium += e.premium;
        if (e.fromTrades) w.prevTrades++;
        if (e.large) w.prevLarge++;
        if (e.side === "buy") w.prevBuyVolume += e.size;
        else if (e.side === "sell") w.prevSellVolume += e.size;
      }
    }
    return w;
  }

  /**
   * Smoothed baseline rate per minute, excluding the most recent `excludeMin`
   * minutes. Prior day volume seen at first observation counts as evidence of
   * earlier activity; a small pseudo-count keeps dormant contracts finite.
   */
  baselinePerMinute(now: number, excludeMin = 5): { volume: number; trades: number; observedMinutes: number; warm: boolean } {
    const endMinute = Math.floor(now / 60_000) - excludeMin;
    const startMinute = Math.floor(this.firstSeenAt / 60_000);
    const observedMinutes = Math.max(0, endMinute - startMinute);
    let vol = 0, trades = 0;
    for (const b of this.minutes) if (b.minute >= startMinute && b.minute < endMinute) { vol += b.volume; trades += b.trades; }
    const priorMinutes = this.initialOpenMinutes;
    const priorVol = this.initialDayVolume ?? 0;
    const pseudoMinutes = 60, pseudoVol = 1; // ≈1 contract per hour when nothing is known
    const minutes = observedMinutes + priorMinutes + pseudoMinutes;
    const tradeMinutes = this.tradeLevelSince === null ? 0 : Math.max(0, endMinute - Math.floor(this.tradeLevelSince / 60_000));
    return {
      volume: (vol + priorVol + pseudoVol) / minutes,
      trades: (trades + 0.2) / (tradeMinutes + 60),
      observedMinutes,
      warm: observedMinutes >= 15 || priorMinutes >= 30,
    };
  }

  dte(now: number): number {
    return daysToExpiration(this.contract.expiration, now);
  }
}
