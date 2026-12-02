/**
 * Multi-symbol equity flow book: one EquityTradeFlowEngine + quote cache per
 * symbol, fed by real prints/quotes. Produces the compact summary the options
 * hunter uses for underlying confirmation. Pure (no network) — the server
 * wraps it around the Alpaca stream hub.
 */
import { EquityTradeFlowEngine, equityFlowScore, type TradeFlowSnapshot } from "@/lib/engine/equityTradeFlow";
import { QuoteCache, type EquityQuote } from "@/lib/marketdata/quotes";
import type { SourceCoverage } from "@/lib/marketdata/dataConfidence";

export interface UnderlyingFlowSummary {
  symbol: string;
  timestamp: number;
  lastPrice: number;
  trades60: number;
  imbalance60: number;
  imbalance300: number;
  deltaVelocity: number;
  volumeMultiple: number;
  accumulation: "NONE" | "POTENTIAL" | "CONFIRMED";
  distribution: "NONE" | "POTENTIAL" | "CONFIRMED";
  absorptionSide: "buy" | "sell" | "none";
  largeBuys: number;
  largeSells: number;
  flowScore: number;
  dataConfidence: number;
  dataMode: TradeFlowSnapshot["dataMode"];
  coverage: SourceCoverage;
  quoteClassifiedPct: number;
}

export function summarizeFlow(s: TradeFlowSnapshot, coverage: SourceCoverage): UnderlyingFlowSummary {
  return {
    symbol: s.symbol, timestamp: s.timestamp, lastPrice: s.lastPrice, trades60: s.windows[60]?.trades ?? s.tradeCount,
    imbalance60: s.windows[60]?.imbalance ?? 0, imbalance300: s.windows[300]?.imbalance ?? 0,
    deltaVelocity: s.deltaVelocity, volumeMultiple: s.volumeMultiple,
    accumulation: s.pressure.accumulation.state, distribution: s.pressure.distribution.state,
    absorptionSide: s.absorptionSide, largeBuys: s.largeCluster.buyCount, largeSells: s.largeCluster.sellCount,
    flowScore: equityFlowScore(s), dataConfidence: s.dataConfidence.score, dataMode: s.dataMode, coverage,
    quoteClassifiedPct: s.quoteClassifiedPct,
  };
}

export class UnderlyingFlowBook {
  private engines = new Map<string, { engine: EquityTradeFlowEngine; quotes: QuoteCache; lastTrade: number }>();

  constructor(private readonly coverage: SourceCoverage, private readonly source: string) {}

  private get(symbol: string) {
    const key = symbol.toUpperCase();
    let e = this.engines.get(key);
    if (!e) {
      const quotes = new QuoteCache();
      e = { engine: new EquityTradeFlowEngine({ quoteCache: quotes, coverage: this.coverage }), quotes, lastTrade: 0 };
      this.engines.set(key, e);
    }
    return e;
  }

  ingestQuote(q: EquityQuote): void {
    this.get(q.symbol).quotes.update(q, q.timestamp);
  }

  ingestTrade(t: { symbol: string; timestamp: number; price: number; size: number; exchange?: string }, receivedAt = Date.now()): void {
    const e = this.get(t.symbol);
    try {
      e.engine.record({ symbol: t.symbol.toUpperCase(), timestamp: t.timestamp, price: t.price, size: t.size, exchange: t.exchange, source: this.source, receivedAt });
      e.lastTrade = Math.max(e.lastTrade, t.timestamp);
    } catch { /* invalid print counted inside the engine */ }
  }

  /** Summary at `now` (wall clock) — windows roll forward even without new prints. Null before any print. */
  summary(symbol: string, now = Date.now()): UnderlyingFlowSummary | null {
    const e = this.engines.get(symbol.toUpperCase());
    if (!e || !e.lastTrade) return null;
    const snap = e.engine.snapshot(Math.max(now, e.lastTrade), this.source);
    return summarizeFlow(snap, this.coverage);
  }

  drop(symbol: string): void {
    this.engines.delete(symbol.toUpperCase());
  }

  symbols(): string[] {
    return [...this.engines.keys()];
  }
}
