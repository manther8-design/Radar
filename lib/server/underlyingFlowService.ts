/**
 * SERVER-ONLY: keeps live equity flow for every watchlist symbol the options
 * hunter asks about, using the shared Alpaca stream hub. Symbols not requested
 * for IDLE_MS are unsubscribed so the free plan's symbol budget is respected.
 */
import { alpacaStockHub, type HubEvent } from "@/lib/server/alpacaStockHub";
import { alpacaConfig } from "@/lib/providers/alpaca/server";
import { UnderlyingFlowBook, type UnderlyingFlowSummary } from "@/lib/marketdata/underlyingFlowBook";

const IDLE_MS = 5 * 60_000;
const MAX_SYMBOLS = 25; // Alpaca free stream allows 30 symbols; keep headroom for the chart symbol

class UnderlyingFlowService {
  private book: UnderlyingFlowBook;
  private subs = new Map<string, { off: () => void; lastRequested: number }>();
  private sweeper: ReturnType<typeof setInterval> | null = null;

  constructor() {
    const feed = alpacaConfig().stockFeed;
    this.book = new UnderlyingFlowBook(feed === "sip" ? "consolidated" : "single-venue", `alpaca-${feed}`);
  }

  ensure(symbols: string[], now = Date.now()): void {
    for (const raw of symbols.slice(0, MAX_SYMBOLS)) {
      const sym = raw.toUpperCase();
      const cur = this.subs.get(sym);
      if (cur) { cur.lastRequested = now; continue; }
      if (this.subs.size >= MAX_SYMBOLS) break;
      const off = alpacaStockHub().subscribe(sym, (e: HubEvent) => {
        if (e.type === "trade" && e.trade.symbol === sym) this.book.ingestTrade(e.trade);
        else if (e.type === "quote" && e.quote.symbol === sym) this.book.ingestQuote(e.quote);
      }, { quotes: true, priority: 1 });
      this.subs.set(sym, { off, lastRequested: now });
    }
    if (!this.sweeper) this.sweeper = setInterval(() => this.sweep(), 60_000);
  }

  private sweep(now = Date.now()): void {
    for (const [sym, s] of this.subs) {
      if (now - s.lastRequested > IDLE_MS) { s.off(); this.subs.delete(sym); this.book.drop(sym); }
    }
    if (!this.subs.size && this.sweeper) { clearInterval(this.sweeper); this.sweeper = null; }
  }

  summaries(symbols: string[], now = Date.now()): Record<string, UnderlyingFlowSummary | null> {
    const out: Record<string, UnderlyingFlowSummary | null> = {};
    for (const s of symbols) out[s.toUpperCase()] = this.book.summary(s, now);
    return out;
  }

  status() {
    return { symbols: [...this.subs.keys()], hub: alpacaStockHub().status() };
  }
}

const g = globalThis as unknown as { __underlyingFlowService?: UnderlyingFlowService };
export function underlyingFlowService(): UnderlyingFlowService {
  if (!g.__underlyingFlowService) g.__underlyingFlowService = new UnderlyingFlowService();
  return g.__underlyingFlowService;
}
