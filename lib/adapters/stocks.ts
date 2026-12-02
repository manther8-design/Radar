import { BaseExchangeAdapter } from "./base";
import { VENUE_CONFIG } from "@/lib/config/venues";
import type { NormalizedTrade, Venue } from "@/lib/types/market";
import { equityQuoteCache } from "@/lib/marketdata/quotes";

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

abstract class StocksAdapter extends BaseExchangeAdapter {
  protected readonly marketType = "stocks" as const;
  protected previousPrice: number | null = null;
  protected previousSide: "buy" | "sell" = "buy";
  protected quoteCurrency = "USD";
  protected quoteExchange = "";

  /** Per-adapter sequence so several prints in the same millisecond get distinct ids. */
  private printSeq = 0;

  protected emitPrint(
    price: number,
    quantity: number,
    timestamp = Date.now(),
    id?: string,
    sideHint?: "buy" | "sell",
  ): void {
    if (!Number.isFinite(price) || price <= 0) return;
    this.printSeq = (this.printSeq + 1) % 1_000_000_000;
    id = id ? `${id}-${this.printSeq}` : `${this.venue}-${timestamp}-${this.printSeq}`;
    const qty = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
    const side =
      sideHint ??
      (this.previousPrice === null
        ? this.previousSide
        : price > this.previousPrice
          ? "buy"
          : price < this.previousPrice
            ? "sell"
            : this.previousSide);
    this.previousPrice = price;
    this.previousSide = side;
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
      marketType: this.marketType,
      currency: this.quoteCurrency,
      exchange: this.quoteExchange || undefined,
    };
    this.emitTrade(trade);

    // Do not fabricate a bid/ask book from prints. Stock order-book panels
    // remain empty unless the provider supplies genuine quote/depth events.
  }
}

/** Live US equity trades via Finnhub (same key style as FX). */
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
 * Live US equity trades via Polygon.io stocks WebSocket.
 * Plan quality: IEX (starter) or full SIP (paid). Set NEXT_PUBLIC_POLYGON_API_KEY.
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
        sym?: string;
        bp?: number;
        bs?: number;
        ap?: number;
        as?: number;
        x?: number;
        c?: number[];
      };
      if (msg.ev === "status") {
        if (msg.status === "auth_success") {
          this.authed = true;
          const ticker = VENUE_CONFIG[this.venue]!.formatSymbol(this.symbol);
          // Trades AND NBBO quotes: quotes enable quote-based trade classification.
          this.ws?.send(JSON.stringify({ action: "subscribe", params: `T.${ticker},Q.${ticker}` }));
          this.setStatus("live");
        } else if (msg.status === "auth_failed" || msg.status === "error") {
          this.reportError(msg.message ?? "Polygon auth failed");
        }
        continue;
      }
      if (msg.ev === "Q" && this.authed) {
        // Invalid / crossed quotes are rejected inside the cache and never used.
        equityQuoteCache.update({
          symbol: (msg.sym ?? this.symbol).toUpperCase(),
          timestamp: Number(msg.t),
          bid: Number(msg.bp),
          bidSize: Number(msg.bs ?? 0),
          ask: Number(msg.ap),
          askSize: Number(msg.as ?? 0),
          source: this.venue,
        }, Date.now());
        continue;
      }
      if (msg.ev !== "T" || !this.authed) continue;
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
 * Alpaca US equities via the app's server-side SSE relay (/api/equities/stream).
 * Receives real trades AND NBBO quotes; quotes feed the shared QuoteCache so
 * prints are classified quote-based. Free plan = IEX (single venue).
 */
export class AlpacaStocksAdapter extends StocksAdapter {
  readonly venue: Venue = "alpaca-stocks";
  private es: EventSource | null = null;

  connect(): void {
    this.disconnect();
    this.setStatus("connecting");
    if (typeof EventSource === "undefined") {
      this.reportError("EventSource unavailable");
      return;
    }
    const symbol = VENUE_CONFIG[this.venue]!.formatSymbol(this.symbol);
    const es = new EventSource(`${VENUE_CONFIG[this.venue]!.websocketUrl}?symbol=${encodeURIComponent(symbol)}`);
    this.es = es;
    es.addEventListener("status", (ev) => {
      const s = JSON.parse((ev as MessageEvent).data) as { state: string; feed: string; message?: string };
      this.quoteExchange = s.feed === "sip" ? "SIP" : "IEX";
      this.lastHeartbeat = Date.now();
      if (s.state === "live") this.setStatus("live");
      else if (s.state === "error" || s.state === "not-configured") this.reportError(s.message ?? `Alpaca ${s.state}`);
      else this.setStatus("connecting");
    });
    es.addEventListener("quote", (ev) => {
      const q = JSON.parse((ev as MessageEvent).data);
      this.lastHeartbeat = Date.now();
      equityQuoteCache.update({ ...q, symbol: this.symbol.toUpperCase() }, Date.now());
    });
    es.addEventListener("trade", (ev) => {
      const t = JSON.parse((ev as MessageEvent).data) as { price: number; size: number; timestamp: number; id?: number };
      this.lastHeartbeat = Date.now();
      if (this.status !== "live") this.setStatus("live");
      this.emitPrint(t.price, t.size, t.timestamp, `alpaca-${t.id ?? t.timestamp}-${t.price}-${t.size}`);
    });
    es.addEventListener("ping", () => { this.lastHeartbeat = Date.now(); });
    // EventSource reconnects by itself; surface the interruption meanwhile.
    es.onerror = () => { if (es.readyState !== EventSource.CLOSED) this.setStatus("connecting"); else this.reportError("Alpaca relay unavailable (503 = keys not configured on server)"); };
  }

  disconnect(): void {
    this.es?.close();
    this.es = null;
    this.setStatus("offline");
  }

  protected buildWsUrl(): string { return ""; }
  protected subscribe(): void {}
  protected handleMessage(): void {}
  protected sendPing(): void {}
}

/**
 * Demo adapter: polls Yahoo chart meta and synthesizes a print stream so the
 * terminal is usable without a Finnhub key (browser CORS via /api/yahoo).
 * Keeps synthesizing outside RTH for practice.
 */
export class DemoStocksAdapter extends StocksAdapter {
  readonly venue: Venue = "demo-stocks";
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastPrice: number | null = null;

  connect(): void {
    this.setStatus("connecting");
    void this.tick();
    this.timer = setInterval(() => void this.tick(), 1200);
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
              currency?: string;
              exchangeName?: string;
            };
          }>;
        };
      };
      const meta = json.chart?.result?.[0]?.meta;
      const price = meta?.fulldayPrice ?? meta?.regularMarketPrice;
      if (price == null || !Number.isFinite(price)) return;
      if (meta?.currency) this.quoteCurrency = meta.currency;
      if (meta?.exchangeName) this.quoteExchange = meta.exchangeName;

      const noise = price * (Math.random() - 0.5) * 0.00025;
      const px = Math.max(0.01, price + noise);
      this.lastPrice = price;
      const size = 50 + Math.floor(Math.random() * 450);
      this.emitPrint(px, size, Date.now());
    } catch (e) {
      this.reportError(e instanceof Error ? e.message : String(e));
    }
  }
}
