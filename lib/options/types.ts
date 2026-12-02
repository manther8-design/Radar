/**
 * Options domain model (provider-neutral). Every provider adapter must map its
 * payloads into these types; analysis engines never see vendor formats.
 */
export type OptionRight = "call" | "put";

export interface OptionContractRef {
  /** Canonical OCC-style id, e.g. "O:AAPL251219C00200000". */
  id: string;
  underlying: string;
  right: OptionRight;
  strike: number;
  /** YYYY-MM-DD */
  expiration: string;
  /** Shares per contract (100 for standard US equity options; adjusted contracts differ). */
  multiplier: number;
}

export interface OptionQuote {
  contractId: string;
  timestamp: number;
  bid: number;
  ask: number;
  bidSize: number;
  askSize: number;
  source: string;
}

export interface OptionTrade {
  contractId: string;
  timestamp: number;
  price: number;
  size: number;
  exchange?: number | string;
  conditions?: Array<number | string>;
  /** Provider sequence / unique id for de-duplication. */
  sequence?: number | string;
  source: string;
}

export interface OptionGreeks {
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
}

/** One row of an options chain snapshot. Missing fields stay null — never invented. */
export interface OptionChainRow {
  contract: OptionContractRef;
  /** Snapshot time (provider time when available, otherwise receive time). */
  timestamp: number;
  dayVolume: number | null;
  openInterest: number | null;
  impliedVolatility: number | null;
  greeks: OptionGreeks;
  lastTrade: { price: number; size: number; timestamp: number } | null;
  quote: OptionQuote | null;
  underlyingPrice: number | null;
  source: string;
  /** "calc" = IV/greeks computed locally from the quote (provider sent none). */
  greeksSource?: "provider" | "calc";
}

/** Underlying context passed into the hunter from the equity side. */
export interface UnderlyingContext {
  symbol: string;
  timestamp: number;
  price: number | null;
  changePct: number | null;
  /** Relative volume vs baseline (0 = unknown). */
  relativeVolume: number;
  /** Equity order flow (absent when no live equity prints). */
  flow?: {
    imbalance60: number;
    imbalance300: number;
    deltaVelocity: number;
    volumeMultiple: number;
    accumulation: "NONE" | "POTENTIAL" | "CONFIRMED";
    distribution: "NONE" | "POTENTIAL" | "CONFIRMED";
    absorptionSide: "buy" | "sell" | "none";
    largeBuys: number;
    largeSells: number;
    dataConfidence: number;
  };
  /** Next earnings date (ms) from the calendar; null = none known. */
  earningsAt?: number | null;
  /** Latest classified headline context (news catalyst engine). */
  catalyst?: { recent: boolean; tone: "POSITIVE" | "NEGATIVE" | "UNCLEAR"; ageHours: number | null; categoryAr: string | null; title: string | null } | null;
  /** Multi-timeframe confluence of the underlying. */
  mtf?: { bias: "BULLISH" | "BEARISH" | "NEUTRAL"; alignmentScore: number; bullish: number; bearish: number; total: number } | null;
  /** Relative strength vs its sector ETF (percentage points), and the sector ETF used. */
  sector?: { etf: string; nameAr: string; rsVsSector: number | null; sectorChangePct: number | null } | null;
  /** Recent swing high/low for breakout / breakdown checks (null when unknown). */
  resistance?: number | null;
  support?: number | null;
}

export type DataFeedMode = "live" | "delayed" | "demo" | "none";

export interface OptionsFeedStatus {
  provider: string;
  mode: DataFeedMode;
  connected: boolean;
  /** Trade-level prints available (vs snapshot-only volume deltas). */
  tradeLevel: boolean;
  quotes: boolean;
  greeks: boolean;
  lastEventAt: number | null;
  latencyMs: number | null;
  message?: string;
  /** Free / indicative feed: signals are TEST only and kept out of real statistics. */
  testMode?: boolean;
  /** Known delay of trade prints (e.g. 15 min on indicative feeds). Windows are evaluated at now − lag. */
  tradeLagMs?: number;
}
