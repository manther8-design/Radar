import { BaseExchangeAdapter } from "./base";
import { VENUE_CONFIG } from "@/lib/config/venues";
import type {
  NormalizedOrderBook,
  NormalizedTrade,
  TradeClassification,
  TradeSide,
  Venue,
} from "@/lib/types/market";

/** Real contemporaneous L1 NBBO quote from an exchange feed (never synthesized). */
export interface RealQuoteL1 {
  bid: number;
  ask: number;
  bidSize?: number;
  askSize?: number;
  timestamp: number;
}

const MAX_QUOTE_AGE_MS = 5_000;

/**
 * Strictly 3-way stock trade classifier:
 *  1. "bid-ask"   — real contemporaneous Bid/Ask quote confirms aggressor (price >= ask or price <= bid)
 *  2. "tick-rule" — estimated via uptick/downtick vs previous trade price
 *  3. "unknown"   — direction cannot be determined (first print, flat price, or midpoint without movement)
 */
export function classifyStockTrade(
  price: number,
  previousPrice: number | null,
  quote?: RealQuoteL1 | null,
  tradeTimestamp = Date.now(),
): { side: TradeSide; classification: TradeClassification } {
  if (
    quote &&
    Number.isFinite(quote.bid) &&
    Number.isFinite(quote.ask) &&
    quote.bid > 0 &&
    quote.ask >= quote.bid &&
    Math.abs(tradeTimestamp - quote.timestamp) <= MAX_QUOTE_AGE_MS
  ) {
    if (price >= quote.ask) return { side: "buy", classification: "bid-ask" };
    if (price <= quote.bid) return { side: "sell", classification: "bid-ask" };
    // Inside spread (bid < price < ask): cannot claim Bid/Ask certainty;
    // fall through to Tick Rule if price moved, else unknown.
  }

  if (previousPrice !== null && Number.isFinite(previousPrice) && previousPrice > 0) {
    if (price > previousPrice) return { side: "buy", classification: "tick-rule" };
    if (price < previousPrice) return { side: "sell", classification: "tick-rule" };
  }

  return { side: "unknown", classification: "unknown" };
}

/** US equity regular + extended session: Mon–Fri 04:00–20:00 America/New_York */
export function isStockMarketOpen(date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  }).formatToParts(date);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  if (weekday === "Sat" || weekday === "Sun") return false;
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  const mins = hour * 60 + minute;
  return mins >= 4 * 60 && mins < 20 * 60;
}

/**
 * Base adapter for US equities.
 * IMPORTANT: Never constructs a synthetic order book or fake liquidity from price action.
 */
abstract class StocksAdapter extends BaseExchangeAdapter {
  protected readonly marketType = "stocks" as const;
  protected previousPrice: number | null = null;
  protected latestRealQuote: RealQuoteL1 | null = null;
  protected quoteCurrency = "USD";
  protected quoteExchange = "";

  protected updateRealQuote(quote: RealQuoteL1): void {
    if (!Number.isFinite(quote.bid) || !Number.isFinite(quote.ask) || quote.bid <= 0 || quote.ask < quote.bid) {
      return;
    }
    this.latestRealQuote = quote;
    // Only emit a real L1 top-of-book when real sizes exist from the exchange quote feed.
    if (quote.bidSize && quote.bidSize > 0 && quote.askSize && quote.askSize > 0) {
      const book: NormalizedOrderBook = {
        venue: this.venue,
        symbol: this.symbol,
        timestamp: quote.timestamp,
        localTimestamp: Date.now(),
        bids: [{ price: quote.bid, size: quote.bidSize, venue: this.venue }],
        asks: [{ price: quote.ask, size: quote.askSize, venue: this.venue }],
      };
      this.emitOrderBook(book);
    }
  }

  protected emitPrint(
    price: number,
    quantity: number,
    timestamp = Date.now(),
    id = `${this.venue}-${timestamp}`,
  ): void {
    if (!Number.isFinite(price) || price <= 0) return;
    const qty = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
    const { side, classification } = classifyStockTrade(
      price,
      this.previousPrice,
      this.latestRealQuote,
      timestamp,
    );
    this.previousPrice = price;

    const trade: NormalizedTrade = {
      id,
      venue: this.venue,
      symbol: this.symbol,
      timestamp,
      localTimestamp: Date.now(),
      price,
      quantity: qty,
      quoteVolume: price * qty,
      side,
      classification,
      marketType: this.marketType,
      currency: this.quoteCurrency,
      exchange: this.quoteExchange || undefined,
    };
    this.emitTrade(trade);
    // Strictly NO synthetic order book emission here.
  }
}

/** Live US equity trades via Finnhub (trades only — classified via Tick Rule or Unknown; no synthetic book). */
export class FinnhubStocksAdapter extends StocksAdapter {
  readonly venue: Venue = "finnhub-stocks";

  protected buildWsUrl(): string {
    const token = process.env.NEXT_PUBLIC_FINNHUB_API_KEY;
    return `${VENUE_CONFIG[this.venue]!.websocketUrl}?token=${encodeURIComponent(token ?? "")}`;
  }

  protected subscribe(): void {
    if (!process.env.NEXT_PUBLIC_FINNHUB_API_KEY) {
      this.reportError("Missing NEXT_PUBLIC_FINNHUB_API_KEY");
      return;
    }
    this.ws?.send(
      JSON.stringify({
        type: "subscribe",
        symbol: VENUE_CONFIG[this.venue]!.formatSymbol(this.symbol),
      }),
    );
  }

  protected handleMessage(raw: unknown): void {
    const message = raw as {
      type?: string;
      data?: Array<{ p: number; t: number; v?: number; s?: string }>;
    };
    if (message.type !== "trade" || !message.data) return;
    if (!isStockMarketOpen()) {
      this.reportError("MARKET CLOSED 🚫", "MARKET CLOSED 🚫");
      return;
    }
    for (const tick of message.data) {
      this.emitPrint(Number(tick.p), Number(tick.v ?? 1), Number(tick.t));
    }
  }

  protected sendPing(): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "ping" }));
  }
}

/**
 * Live US equity trades + real L1 quotes via Polygon.io stocks WebSocket.
 * Subscribes to both T.<symbol> (trades) and Q.<symbol> (real Bid/Ask quotes)
 * so trades can be classified with real Bid/Ask when quotes are available.
 */
export class PolygonStocksAdapter extends StocksAdapter {
  readonly venue: Venue = "polygon-stocks";
  private authed = false;

  protected buildWsUrl(): string {
    return VENUE_CONFIG[this.venue]!.websocketUrl;
  }

  protected subscribe(): void {
    const token = process.env.NEXT_PUBLIC_POLYGON_API_KEY;
    if (!token) {
      this.reportError("Missing NEXT_PUBLIC_POLYGON_API_KEY");
      return;
    }
    this.authed = false;
    this.ws?.send(JSON.stringify({ action: "auth", params: token }));
  }

  protected handleMessage(raw: unknown): void {
    const messages = Array.isArray(raw) ? raw : [raw];
    for (const message of messages) {
      const msg = message as {
        ev?: string;
        status?: string;
        message?: string;
        p?: number;
        s?: number;
        t?: number;
        bp?: number;
        ap?: number;
        bs?: number;
        as?: number;
        sym?: string;
      };
      if (msg.ev === "status") {
        if (msg.status === "auth_success") {
          this.authed = true;
          const ticker = VENUE_CONFIG[this.venue]!.formatSymbol(this.symbol);
          this.ws?.send(JSON.stringify({ action: "subscribe", params: `T.${ticker},Q.${ticker}` }));
          this.setStatus("live");
        } else if (msg.status === "auth_failed" || msg.status === "error") {
          this.reportError(msg.message ?? "Polygon auth failed");
        }
        continue;
      }
      if (!this.authed) continue;
      if (msg.ev === "Q" && msg.bp != null && msg.ap != null) {
        this.updateRealQuote({
          bid: Number(msg.bp),
          ask: Number(msg.ap),
          bidSize: msg.bs != null ? Number(msg.bs) : undefined,
          askSize: msg.as != null ? Number(msg.as) : undefined,
          timestamp: Number(msg.t ?? Date.now()),
        });
        continue;
      }
      if (msg.ev !== "T") continue;
      if (!isStockMarketOpen()) {
        this.reportError("MARKET CLOSED 🚫", "MARKET CLOSED 🚫");
        return;
      }
      this.emitPrint(Number(msg.p), Number(msg.s ?? 1), Number(msg.t ?? Date.now()));
    }
  }

  protected sendPing(): void {
    // Polygon stocks WS does not require app-level ping; heartbeats arrive as status events.
  }
}

/**
 * Yahoo delayed/extended-hours quote poller ($0 starter feed).
 * Emits ONLY observed Yahoo price prints (NO artificial noise, NO synthetic order book).
 * Direction is honestly tagged as "tick-rule" when price moves or "unknown" when unchanged.
 */
export class DemoStocksAdapter extends StocksAdapter {
  readonly venue: Venue = "demo-stocks";
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastCumulativeVolume: number | null = null;

  connect(): void {
    this.setStatus("connecting");
    void this.tick();
    this.timer = setInterval(() => void this.tick(), 3_000);
    this.setStatus("live");
  }

  disconnect(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.setStatus("offline");
  }

  protected buildWsUrl(): string {
    return "";
  }

  protected subscribe(): void {}

  protected handleMessage(): void {}

  protected sendPing(): void {}

  private async tick(): Promise<void> {
    try {
      const symbol = this.symbol.toUpperCase();
      const url = `/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            meta?: {
              regularMarketPrice?: number;
              fulldayPrice?: number;
              regularMarketVolume?: number;
              currency?: string;
              exchangeName?: string;
            };
            indicators?: {
              quote?: Array<{ close?: (number | null)[]; volume?: (number | null)[] }>;
            };
          }>;
        };
      };
      const result = json.chart?.result?.[0];
      const meta = result?.meta;
      const closes = result?.indicators?.quote?.[0]?.close ?? [];
      let lastBarClose: number | null = null;
      for (let i = closes.length - 1; i >= 0; i--) {
        if (closes[i] != null && Number.isFinite(closes[i])) {
          lastBarClose = Number(closes[i]);
          break;
        }
      }
      // Prefer freshest prepost 1m bar close (for premarket/after-hours accuracy), then meta price
      const price = lastBarClose ?? meta?.fulldayPrice ?? meta?.regularMarketPrice;
      if (price == null || !Number.isFinite(price) || price <= 0) return;
      if (meta?.currency) this.quoteCurrency = meta.currency;
      if (meta?.exchangeName) this.quoteExchange = meta.exchangeName;

      const cumVol = typeof meta?.regularMarketVolume === "number" ? meta.regularMarketVolume : null;
      const deltaVol =
        cumVol != null && this.lastCumulativeVolume != null && cumVol > this.lastCumulativeVolume
          ? cumVol - this.lastCumulativeVolume
          : 1;
      if (cumVol != null) this.lastCumulativeVolume = cumVol;

      // Emit true observed price without random noise and without any synthetic order book
      this.emitPrint(price, deltaVol, Date.now());
    } catch (e) {
      this.reportError(e instanceof Error ? e.message : String(e));
    }
  }
}
