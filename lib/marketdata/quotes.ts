/**
 * Phase 4.1 — Quote validation and quote cache.
 *
 * A quote is only used to classify a trade when it is structurally valid,
 * not crossed, not stale relative to the trade, and not newer than the trade
 * (a quote stamped after the print would be look-ahead).
 */
import type { EquityQuote } from "@/lib/providers/equities/contracts";

export type { EquityQuote };

export type QuoteIssue =
  | "missing-symbol"
  | "bad-timestamp"
  | "future-timestamp"
  | "non-positive-bid"
  | "non-positive-ask"
  | "bad-size"
  | "crossed"
  | "locked"
  | "wide-spread"
  | "stale";

export interface QuoteValidationOptions {
  /** Quote older than this (relative to `now`) is stale. */
  maxAgeMs: number;
  /** Spread wider than this percentage of mid is flagged (still structurally valid). */
  maxSpreadPct: number;
  /** Allowed clock skew when a quote timestamp is ahead of `now`. */
  maxFutureSkewMs: number;
}

export const DEFAULT_QUOTE_VALIDATION: QuoteValidationOptions = {
  maxAgeMs: 2_000,
  maxSpreadPct: 2,
  maxFutureSkewMs: 1_000,
};

export interface QuoteValidation {
  /** Structurally sound: positive prices, not crossed, sane timestamp. */
  valid: boolean;
  /** Valid AND fresh AND spread acceptable — safe for trade classification. */
  usable: boolean;
  issues: QuoteIssue[];
  mid: number;
  spread: number;
  spreadPct: number;
  ageMs: number;
}

export function validateQuote(
  q: Partial<EquityQuote> | null | undefined,
  now: number,
  options: Partial<QuoteValidationOptions> = {},
): QuoteValidation {
  const cfg = { ...DEFAULT_QUOTE_VALIDATION, ...options };
  const issues: QuoteIssue[] = [];
  const bid = Number(q?.bid);
  const ask = Number(q?.ask);
  const ts = Number(q?.timestamp);
  if (!q?.symbol) issues.push("missing-symbol");
  if (!Number.isFinite(ts) || ts <= 0) issues.push("bad-timestamp");
  else if (ts - now > cfg.maxFutureSkewMs) issues.push("future-timestamp");
  if (!Number.isFinite(bid) || bid <= 0) issues.push("non-positive-bid");
  if (!Number.isFinite(ask) || ask <= 0) issues.push("non-positive-ask");
  const bidSize = q?.bidSize;
  const askSize = q?.askSize;
  if (
    (bidSize !== undefined && !(Number.isFinite(bidSize) && bidSize >= 0)) ||
    (askSize !== undefined && !(Number.isFinite(askSize) && askSize >= 0))
  ) issues.push("bad-size");

  const pricesOk = Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask > 0;
  if (pricesOk && bid > ask) issues.push("crossed");
  if (pricesOk && bid === ask) issues.push("locked");
  const mid = pricesOk ? (bid + ask) / 2 : 0;
  const spread = pricesOk ? ask - bid : 0;
  const spreadPct = mid > 0 ? (spread / mid) * 100 : 0;
  if (pricesOk && bid <= ask && spreadPct > cfg.maxSpreadPct) issues.push("wide-spread");
  const ageMs = Number.isFinite(ts) ? Math.max(0, now - ts) : Infinity;
  if (Number.isFinite(ts) && ageMs > cfg.maxAgeMs) issues.push("stale");

  const fatal: QuoteIssue[] = ["missing-symbol", "bad-timestamp", "future-timestamp", "non-positive-bid", "non-positive-ask", "bad-size", "crossed"];
  const valid = !issues.some((i) => fatal.includes(i));
  // A locked market cannot tell buyer from seller; a wide spread makes "near ask" meaningless.
  const usable = valid && !issues.includes("stale") && !issues.includes("locked") && !issues.includes("wide-spread");
  return { valid, usable, issues, mid, spread, spreadPct, ageMs };
}

export interface QuoteCacheStats {
  received: number;
  rejected: number;
  staleLookups: number;
  lastQuoteAt: number;
}

/**
 * Latest-valid-quote cache keyed by symbol. Invalid quotes are counted and
 * dropped; they never overwrite a previously valid quote.
 */
export class QuoteCache {
  private quotes = new Map<string, EquityQuote>();
  private stats: QuoteCacheStats = { received: 0, rejected: 0, staleLookups: 0, lastQuoteAt: 0 };

  constructor(private readonly options: Partial<QuoteValidationOptions> = {}) {}

  update(q: EquityQuote, now = q.timestamp): QuoteValidation {
    this.stats.received++;
    // Freshness is judged at lookup time, so validate structure with an infinite age budget here.
    const v = validateQuote(q, now, { ...this.options, maxAgeMs: Number.POSITIVE_INFINITY, maxSpreadPct: Number.POSITIVE_INFINITY });
    if (!v.valid) {
      this.stats.rejected++;
      return v;
    }
    const key = q.symbol.toUpperCase();
    const prev = this.quotes.get(key);
    if (prev && prev.timestamp > q.timestamp) {
      // Out-of-order quote: keep the newer one.
      return v;
    }
    this.quotes.set(key, { ...q, symbol: key });
    this.stats.lastQuoteAt = Math.max(this.stats.lastQuoteAt, q.timestamp);
    return v;
  }

  latest(symbol: string): EquityQuote | undefined {
    return this.quotes.get(symbol.toUpperCase());
  }

  /**
   * Quote usable to classify a trade printed at `atTimestamp`.
   * Returns undefined if no quote, quote stale, quote newer than the trade, or unusable.
   */
  usableAt(symbol: string, atTimestamp: number): { quote: EquityQuote; validation: QuoteValidation } | undefined {
    const quote = this.latest(symbol);
    if (!quote) return undefined;
    const cfg = { ...DEFAULT_QUOTE_VALIDATION, ...this.options };
    if (quote.timestamp > atTimestamp + cfg.maxFutureSkewMs) return undefined;
    const validation = validateQuote(quote, atTimestamp, this.options);
    if (!validation.usable) {
      if (validation.issues.includes("stale")) this.stats.staleLookups++;
      return undefined;
    }
    return { quote, validation };
  }

  getStats(): QuoteCacheStats {
    return { ...this.stats };
  }

  clear(symbol?: string): void {
    if (symbol) this.quotes.delete(symbol.toUpperCase());
    else this.quotes.clear();
  }
}

/** Process-wide cache shared by quote-capable adapters and the equity flow store. */
export const equityQuoteCache = new QuoteCache();
