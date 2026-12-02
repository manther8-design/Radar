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

class AlpacaStockHub {
  private ws: Sock | null = null;
  private refs = new Map<string, number>();
  private listeners = new Set<Listener>();
  private state: HubState = "idle";
  private message: string | undefined;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private authed = false;

  status() {
    return { state: this.state, message: this.message, feed: alpacaConfig().stockFeed, symbols: [...this.refs.keys()], listeners: this.listeners.size };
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
  subscribe(symbol: string, listener: Listener): () => void {
    const sym = symbol.toUpperCase();
    this.listeners.add(listener);
    const was = this.refs.get(sym) ?? 0;
    this.refs.set(sym, was + 1);
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    listener({ type: "status", state: this.state, feed: alpacaConfig().stockFeed, message: this.message });
    if (!this.ws) this.connect();
    else if (was === 0 && this.authed) this.send({ action: "subscribe", trades: [sym], quotes: [sym] });
    return () => {
      this.listeners.delete(listener);
      const n = (this.refs.get(sym) ?? 1) - 1;
      if (n <= 0) {
        this.refs.delete(sym);
        if (this.authed) this.send({ action: "unsubscribe", trades: [sym], quotes: [sym] });
      } else this.refs.set(sym, n);
      if (this.refs.size === 0 && !this.idleTimer) this.idleTimer = setTimeout(() => this.close(), 30_000);
    };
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
          const syms = [...this.refs.keys()];
          if (syms.length) this.send({ action: "subscribe", trades: syms, quotes: syms });
          this.setState("live");
        } else if (c.kind === "error") {
          // 406 = connection limit exceeded (free plan allows one), 401/402 = auth.
          this.setState("error", `Alpaca ${c.code ?? ""}: ${c.message ?? "error"}`);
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
