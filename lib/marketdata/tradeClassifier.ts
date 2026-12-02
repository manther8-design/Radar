/**
 * Phase 4.1 — Trade classification.
 *
 * Quote-based (Lee-Ready style location test) when a usable quote exists,
 * tick-rule fallback otherwise. The method is always recorded so downstream
 * engines can weight quote-based and inferred sides differently. None of these
 * are exchange-reported aggressor flags.
 */
export type TradeSide = "buy" | "sell" | "neutral" | "unknown";
/** "estimate" = snapshot-level guess (last price vs bid/ask), never mixed with quote-classified stats. */
export type ClassificationMethod = "quote" | "tick" | "estimate" | "unknown";
export type QuoteLocation =
  | "above-ask"
  | "at-ask"
  | "near-ask"
  | "upper-half"
  | "mid"
  | "lower-half"
  | "near-bid"
  | "at-bid"
  | "below-bid";

export interface Classification {
  side: TradeSide;
  method: ClassificationMethod;
  /** 0..1 — how much the side attribution can be trusted. */
  confidence: number;
  location: QuoteLocation | null;
}

export interface ClassifierQuote {
  bid: number;
  ask: number;
}

export interface ClassifierOptions {
  /** Fraction of the spread from the touch still treated as "near" (0..0.5). */
  nearFraction: number;
  /** Fraction of the spread around the midpoint treated as midpoint (neutral). */
  midFraction: number;
}

const DEFAULTS: ClassifierOptions = { nearFraction: 0.2, midFraction: 0.1 };

export const CLASSIFICATION_CONFIDENCE = {
  quoteTouch: 0.95,
  quoteNear: 0.8,
  quoteHalf: 0.6,
  quoteMid: 0.5,
  tickUptick: 0.45,
  tickZero: 0.35,
} as const;

export function classifyAgainstQuote(price: number, quote: ClassifierQuote, options: Partial<ClassifierOptions> = {}): Classification {
  const cfg = { ...DEFAULTS, ...options };
  const { bid, ask } = quote;
  const spread = ask - bid;
  const mid = (bid + ask) / 2;
  const eps = Math.max(1e-9, Math.abs(mid) * 1e-9);
  if (price > ask + eps) return { side: "buy", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteTouch, location: "above-ask" };
  if (Math.abs(price - ask) <= eps) return { side: "buy", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteTouch, location: "at-ask" };
  if (price < bid - eps) return { side: "sell", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteTouch, location: "below-bid" };
  if (Math.abs(price - bid) <= eps) return { side: "sell", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteTouch, location: "at-bid" };
  if (spread <= 0) return { side: "neutral", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteMid, location: "mid" };
  const pos = (price - bid) / spread; // 0 at bid, 1 at ask
  if (pos >= 1 - cfg.nearFraction) return { side: "buy", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteNear, location: "near-ask" };
  if (pos <= cfg.nearFraction) return { side: "sell", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteNear, location: "near-bid" };
  if (Math.abs(pos - 0.5) <= cfg.midFraction) return { side: "neutral", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteMid, location: "mid" };
  return pos > 0.5
    ? { side: "buy", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteHalf, location: "upper-half" }
    : { side: "sell", method: "quote", confidence: CLASSIFICATION_CONFIDENCE.quoteHalf, location: "lower-half" };
}

/** Stateful tick-rule classifier (uptick = buy, downtick = sell, zero-tick inherits). */
export class TickRuleClassifier {
  private lastPrice: number | null = null;
  private lastSide: "buy" | "sell" | null = null;

  classify(price: number): Classification {
    if (this.lastPrice === null) {
      this.lastPrice = price;
      return { side: "unknown", method: "unknown", confidence: 0, location: null };
    }
    let side: "buy" | "sell" | null;
    let confidence: number = CLASSIFICATION_CONFIDENCE.tickUptick;
    if (price > this.lastPrice) side = "buy";
    else if (price < this.lastPrice) side = "sell";
    else {
      side = this.lastSide;
      confidence = CLASSIFICATION_CONFIDENCE.tickZero;
    }
    this.lastPrice = price;
    if (!side) return { side: "unknown", method: "unknown", confidence: 0, location: null };
    this.lastSide = side;
    return { side, method: "tick", confidence, location: null };
  }

  /** Keep tick state in sync when a print is classified by quote instead. */
  observe(price: number, side: TradeSide): void {
    this.lastPrice = price;
    if (side === "buy" || side === "sell") this.lastSide = side;
  }

  reset(): void {
    this.lastPrice = null;
    this.lastSide = null;
  }
}

/** Classify one print: quote first (when supplied and usable), tick rule otherwise. */
export function classifyTrade(
  price: number,
  quote: ClassifierQuote | null | undefined,
  tick: TickRuleClassifier,
  options: Partial<ClassifierOptions> = {},
): Classification {
  if (quote && quote.bid > 0 && quote.ask > 0 && quote.ask >= quote.bid) {
    const c = classifyAgainstQuote(price, quote, options);
    tick.observe(price, c.side);
    return c;
  }
  return tick.classify(price);
}
