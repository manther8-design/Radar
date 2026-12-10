/**
 * SERVER-ONLY: one shared Alpaca stocks WebSocket for the whole server process.
 * Browser clients receive trades/quotes through the SSE route; Alpaca keys
 * stay on the server. Symbols are reference-counted; the upstream connection
 * reconnects with exponential backoff and closes when nobody is listening.
 *
 * Uses Node's built-in WebSocket (Node ≥ 22). The `ws` package is only a
 * fallback: bundling it with webpack breaks its optional native helpers
 * ("bufferUtil.mask is not a function").
 */
type Sock = {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
};
const OPEN = 1;

function openSocket(url: string): Sock {
  const Native = (globalThis as unknown as { WebSocket?: new (u: string) => Sock }).WebSocket;
  if (Native) return new Native(url);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const WS = require("ws") as new (u: string) => Sock;
  return new WS(url);
}
import { alpacaConfig } from "@/lib/providers/alpaca/server";
import { normalizeAlpacaStockMessages, type AlpacaStockTrade } from "@/lib/providers/alpaca/normalize";
import { backoffMs } from "@/lib/providers/registry";
import type { EquityQuote } from "@/lib/providers/equities/contracts";

export type HubState = "idle" | "connecting" | "authenticating" | "live" | "error" | "not-configured";
export type HubEvent =
  | { type: "trade"; trade: AlpacaStockTrade }
  | { type: "quote"; quote: EquityQuote }
  | { type: "status"; state: HubState; feed: string; message?: string };

type Listener = (e: HubEvent) => void;

/** Subscription options: the chart stream needs quotes and wins the budget; background flow needs trades only. */
export interface HubSubOpts { quotes?: boolean; priority?: number }

/**
 * Alpaca's free (Basic) plan caps stream subscriptions (each symbol×channel counts). Asking for
 * more makes Alpaca reject the request with 405 "symbol limit exceeded" — and then NOTHING
 * streams, not even the chart symbol. The hub therefore plans subscriptions inside a budget:
 * high-priority symbols (the open chart) get trades + quotes first, background symbols get
 * trades only, and anything past the budget is left to Yahoo. On a 405 the budget shrinks
 * and the plan is re-sent.
 */
const DEFAULT_BUDGET = Math.max(1, Number(process.env.ALPACA_SYMBOL_LIMIT) || 30);

class AlpacaStockHub {
  private ws: Sock | null = null;
  private refs = new Map<string, number>();
  private wants = new Map<string, { quotes: number; priority: number }>();
  private budget = DEFAULT_BUDGET;
  private subTrades = new Set<string>();
  private subQuotes = new Set<string>();
  private dropped: string[] = [];
  private listeners = new Set<Listener>();
  private state: HubState = "idle";
  private message: string | undefined;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private authed = false;

  status() {
    return {
      state: this.state, message: this.message, feed: alpacaConfig().stockFeed, symbols: [...this.refs.keys()], listeners: this.listeners.size,
      budget: this.budget, trades: [...this.subTrades], quotes: [...this.subQuotes], notStreamed: this.dropped,
    };
  }

  private emit(e: HubEvent) {
    for (const l of this.listeners) {
      try { l(e); } catch { /* a broken client must not stop the hub */ }
    }
  }

  private setState(state: HubState, message?: string) {
    this.state = state;
    this.message = message;
    this.emit({ type: "status", state, feed: alpacaConfig().stockFeed, message });
  }

  /** Subscribe a listener to a symbol; returns an unsubscribe function. */
  subscribe(symbol: string, listener: Listener, opts: HubSubOpts = {}): () => void {
    const sym = symbol.toUpperCase();
    const quotes = opts.quotes !== false ? 1 : 0;
    const priority = opts.priority ?? 1;
    this.listeners.add(listener);
    this.refs.set(sym, (this.refs.get(sym) ?? 0) + 1);
    const w = this.wants.get(sym) ?? { quotes: 0, priority: 0 };
    this.wants.set(sym, { quotes: w.quotes + quotes, priority: Math.max(w.priority, priority) });
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    listener({ type: "status", state: this.state, feed: alpacaConfig().stockFeed, message: this.message });
    if (!this.ws) this.connect();
    else if (this.authed) this.reconcile();
    return () => {
      this.listeners.delete(listener);
      const n = (this.refs.get(sym) ?? 1) - 1;
      if (n <= 0) { this.refs.delete(sym); this.wants.delete(sym); }
      else {
        this.refs.set(sym, n);
        const cur = this.wants.get(sym);
        if (cur) this.wants.set(sym, { quotes: Math.max(0, cur.quotes - quotes), priority: cur.priority });
      }
      if (this.authed) this.reconcile();
      if (this.refs.size === 0 && !this.idleTimer) this.idleTimer = setTimeout(() => this.close(), 30_000);
    };
  }

  /** Desired subscriptions inside the budget: priority first, trades before quotes for background symbols. */
  private plan(): { trades: Set<string>; quotes: Set<string>; dropped: string[] } {
    const order = [...this.wants.entries()].sort((a, b) => b[1].priority - a[1].priority || (this.refs.get(b[0]) ?? 0) - (this.refs.get(a[0]) ?? 0));
    const trades = new Set<string>(), quotes = new Set<string>();
    let used = 0;
    // 1) high-priority symbols: trades + quotes
    for (const [sym, w] of order) {
      if (w.priority < 2) continue;
      if (used < this.budget) { trades.add(sym); used++; }
      if (w.quotes > 0 && used < this.budget) { quotes.add(sym); used++; }
    }
    // 2) everything else: trades only
    for (const [sym] of order) {
      if (trades.has(sym)) continue;
      if (used < this.budget) { trades.add(sym); used++; }
    }
    // 3) leftover budget: quotes for background symbols too (better buy/sell side)
    for (const [sym] of order) {
      if (used >= this.budget) break;
      if (trades.has(sym) && !quotes.has(sym)) { quotes.add(sym); used++; }
    }
    const dropped = order.map(([s]) => s).filter((s) => !trades.has(s));
    return { trades, quotes, dropped };
  }

  /** Send only the differences between the current and the planned subscriptions. */
  private reconcile() {
    const p = this.plan();
    const unT = [...this.subTrades].filter((s) => !p.trades.has(s));
    const unQ = [...this.subQuotes].filter((s) => !p.quotes.has(s));
    if (unT.length || unQ.length) this.send({ action: "unsubscribe", trades: unT, quotes: unQ });
    const addT = [...p.trades].filter((s) => !this.subTrades.has(s));
    const addQ = [...p.quotes].filter((s) => !this.subQuotes.has(s));
    if (addT.length || addQ.length) this.send({ action: "subscribe", trades: addT, quotes: addQ });
    this.subTrades = p.trades;
    this.subQuotes = p.quotes;
    this.dropped = p.dropped;
  }

  private send(msg: unknown) {
    if (this.ws && this.ws.readyState === OPEN) this.ws.send(JSON.stringify(msg));
  }

  private connect() {
    const cfg = alpacaConfig();
    if (!cfg.configured) { this.setState("not-configured", "ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY not set"); return; }
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.authed = false;
    this.setState("connecting");
    let ws: Sock;
    try {
      ws = openSocket(`${cfg.streamBase}/v2/${cfg.stockFeed}`);
    } catch (e) {
      this.setState("error", e instanceof Error ? e.message : "WebSocket unavailable");
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.setState("authenticating");
      try {
        ws.send(JSON.stringify({ action: "auth", key: cfg.keyId, secret: cfg.secret }));
      } catch (e) {
        this.setState("error", e instanceof Error ? e.message : "auth send failed");
      }
    };
    ws.onmessage = (ev) => {
      let parsed: unknown;
      const raw = ev.data;
      try { parsed = JSON.parse(typeof raw === "string" ? raw : Buffer.from(raw as ArrayBuffer).toString("utf8")); } catch { return; }
      const batch = normalizeAlpacaStockMessages(parsed, cfg.stockFeed);
      for (const c of batch.control) {
        if (c.kind === "authenticated") {
          this.authed = true;
          this.attempts = 0;
          this.subTrades = new Set();
          this.subQuotes = new Set();
          this.reconcile();
          this.setState("live", this.dropped.length ? `Limited plan: ${this.dropped.length} symbol(s) use Yahoo` : undefined);
        } else if (c.kind === "error") {
          if (c.code === 405 || /symbol limit/i.test(c.message ?? "")) {
            // Over the plan's limit: Alpaca rejected the whole request. Shrink and re-send.
            const used = this.subTrades.size + this.subQuotes.size;
            this.budget = Math.max(1, Math.min(this.budget, used) - Math.max(2, Math.ceil(used * 0.25)));
            this.send({ action: "unsubscribe", trades: [...this.subTrades], quotes: [...this.subQuotes] });
            this.subTrades = new Set();
            this.subQuotes = new Set();
            this.reconcile();
            this.setState("live", `Symbol limit — streaming ${this.subTrades.size} symbol(s), ${this.dropped.length} via Yahoo`);
          } else {
            // 406 = connection limit exceeded (free plan allows one), 401/402 = auth.
            this.setState("error", `Alpaca ${c.code ?? ""}: ${c.message ?? "error"}`);
          }
        }
      }
      for (const trade of batch.trades) this.emit({ type: "trade", trade });
      for (const quote of batch.quotes) this.emit({ type: "quote", quote });
    };
    ws.onclose = () => {
      this.ws = null;
      this.authed = false;
      if (this.refs.size === 0) { this.setState("idle"); return; }
      const delay = backoffMs(this.attempts++, 2_000, 60_000);
      this.setState(this.state === "error" ? "error" : "connecting", `Reconnecting in ${Math.round(delay / 1000)}s`);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => { /* close follows; handled there */ };
  }

  private close() {
    this.idleTimer = null;
    if (this.refs.size > 0) return;
    this.ws?.close();
    this.ws = null;
  }
}

const g = globalThis as unknown as { __alpacaStockHub?: AlpacaStockHub };
export function alpacaStockHub(): AlpacaStockHub {
  if (!g.__alpacaStockHub) g.__alpacaStockHub = new AlpacaStockHub();
  return g.__alpacaStockHub;
}
