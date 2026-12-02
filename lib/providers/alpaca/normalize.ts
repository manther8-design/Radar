/**
 * Alpaca adapter — pure payload normalizers (stocks WS + options REST).
 *
 * Feeds:
 *  - Stocks: "iex" (free, single venue IEX) or "sip" (paid, all US exchanges).
 *  - Options: "indicative" (free; derived from OPRA, NOT actual OPRA quotes,
 *    trades delayed 15 min) or "opra" (paid, real-time consolidated).
 * The free feeds are always labelled TEST/INDICATIVE downstream.
 */
import { parseOcc } from "@/lib/options/occ";
import type { OptionChainRow, OptionQuote, OptionTrade, DataFeedMode } from "@/lib/options/types";
import type { EquityQuote } from "@/lib/providers/equities/contracts";

export type AlpacaStockFeed = "iex" | "sip";
export type AlpacaOptionsFeed = "indicative" | "opra";
export const ALPACA_OPTIONS_PROVIDER_ID = "alpaca-options";

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** RFC-3339 (nanosecond precision allowed) → epoch ms. */
export function rfc3339ToMs(v: unknown): number | null {
  if (typeof v !== "string" || !v) return null;
  const ms = Date.parse(v.replace(/(\.\d{3})\d+/, "$1"));
  return Number.isFinite(ms) ? ms : null;
}

const NY_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
export function nyDate(ms: number): string {
  return NY_DATE.format(new Date(ms));
}

export function toAlpacaOptionSymbol(id: string): string {
  return id.replace(/^O:/, "");
}

export function optionsFeedMode(feed: AlpacaOptionsFeed): DataFeedMode {
  // Indicative quotes are derived values and trades are 15-min delayed: never "live".
  return feed === "opra" ? "live" : "delayed";
}

export function isTestFeed(stock: AlpacaStockFeed, options: AlpacaOptionsFeed): { stocks: boolean; options: boolean } {
  return { stocks: stock !== "sip", options: options !== "opra" };
}

// ───────────────────────── Stocks WebSocket ─────────────────────────

export interface AlpacaStockTrade { symbol: string; timestamp: number; price: number; size: number; exchange?: string; conditions?: string[]; id?: number }

export interface AlpacaStreamBatch {
  trades: AlpacaStockTrade[];
  quotes: EquityQuote[];
  control: Array<{ kind: "connected" | "authenticated" | "subscription" | "error"; code?: number; message?: string }>;
  rejected: number;
}

/** Alpaca stream frames are JSON arrays of messages with a "T" type field. */
export function normalizeAlpacaStockMessages(raw: unknown, feed: AlpacaStockFeed): AlpacaStreamBatch {
  const out: AlpacaStreamBatch = { trades: [], quotes: [], control: [], rejected: 0 };
  const list = Array.isArray(raw) ? raw : [raw];
  for (const m of list as Array<Record<string, unknown>>) {
    const T = m?.T;
    if (T === "success") {
      out.control.push({ kind: m.msg === "authenticated" ? "authenticated" : "connected", message: String(m.msg ?? "") });
    } else if (T === "subscription") {
      out.control.push({ kind: "subscription" });
    } else if (T === "error") {
      out.control.push({ kind: "error", code: num(m.code) ?? undefined, message: String(m.msg ?? "error") });
    } else if (T === "t") {
      const ts = rfc3339ToMs(m.t), p = num(m.p), s = num(m.s);
      if (!m.S || !ts || p === null || p <= 0 || s === null || s <= 0) { out.rejected++; continue; }
      out.trades.push({ symbol: String(m.S).toUpperCase(), timestamp: ts, price: p, size: s, exchange: feed === "iex" ? "IEX" : (m.x as string | undefined), conditions: Array.isArray(m.c) ? (m.c as string[]) : undefined, id: num(m.i) ?? undefined });
    } else if (T === "q") {
      const ts = rfc3339ToMs(m.t);
      if (!m.S || !ts) { out.rejected++; continue; }
      out.quotes.push({
        symbol: String(m.S).toUpperCase(), timestamp: ts,
        bid: num(m.bp) ?? NaN, bidSize: num(m.bs) ?? 0, ask: num(m.ap) ?? NaN, askSize: num(m.as) ?? 0,
        venue: feed === "iex" ? "IEX" : "SIP", source: `alpaca-${feed}`,
      });
    }
  }
  return out;
}

// ───────────────────────── Options REST ─────────────────────────

interface AlpacaOptTrade { t?: string; x?: string; p?: number; s?: number; c?: string }
interface AlpacaOptQuote { t?: string; ap?: number; as?: number; bp?: number; bs?: number }
interface AlpacaOptBar { v?: number; c?: number; t?: string }
interface AlpacaOptSnapshot {
  latestTrade?: AlpacaOptTrade; latestQuote?: AlpacaOptQuote;
  greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number };
  impliedVolatility?: number; dailyBar?: AlpacaOptBar;
}
interface AlpacaContract { symbol?: string; type?: string; strike_price?: string | number; expiration_date?: string; size?: string | number; open_interest?: string | number | null; open_interest_date?: string | null; underlying_symbol?: string }

export interface AlpacaNormalizedChain {
  rows: OptionChainRow[];
  rejected: number;
  mode: DataFeedMode;
  hasQuotes: boolean;
  hasTrades: boolean;
  hasGreeks: boolean;
}

/**
 * Merge chain snapshots (prices, greeks, IV, day bar) with contract reference
 * data (open interest, contract size). OI and size stay null / reject when
 * the reference data is missing — never defaulted for adjusted contracts.
 */
export function normalizeAlpacaOptionChain(
  snapshotsJson: unknown,
  contracts: AlpacaContract[],
  receivedAt: number,
  feed: AlpacaOptionsFeed,
  underlyingPrice: number | null = null,
): AlpacaNormalizedChain {
  const snaps = (snapshotsJson as { snapshots?: Record<string, AlpacaOptSnapshot> })?.snapshots;
  const ref = new Map<string, AlpacaContract>();
  for (const c of contracts) if (c.symbol) ref.set(c.symbol.toUpperCase(), c);
  const rows: OptionChainRow[] = [];
  let rejected = 0, hasQuotes = false, hasTrades = false, hasGreeks = false;
  if (!snaps || typeof snaps !== "object") return { rows, rejected, mode: "none", hasQuotes, hasTrades, hasGreeks };
  for (const [sym, s] of Object.entries(snaps)) {
    const probe = parseOcc(sym);
    if (!probe) { rejected++; continue; }
    const c = ref.get(sym.toUpperCase());
    const size = num(c?.size);
    const multiplier = size ?? (/\d$/.test(probe.underlying) ? NaN : 100);
    if (!(multiplier > 0)) { rejected++; continue; }
    if (c) {
      const strike = num(c.strike_price);
      if ((strike !== null && Math.abs(strike - probe.strike) > 1e-6) || (c.type && c.type !== probe.right) || (c.expiration_date && c.expiration_date !== probe.expiration)) { rejected++; continue; }
    }
    const contract = { ...probe, multiplier };
    const lq = s.latestQuote, lt = s.latestTrade;
    const qTs = rfc3339ToMs(lq?.t), bid = num(lq?.bp), ask = num(lq?.ap);
    const quote: OptionQuote | null = qTs && ask !== null && ask > 0 && bid !== null && bid >= 0 && bid <= ask
      ? { contractId: contract.id, timestamp: qTs, bid, ask, bidSize: num(lq?.bs) ?? 0, askSize: num(lq?.as) ?? 0, source: `${ALPACA_OPTIONS_PROVIDER_ID}:${feed}` }
      : null;
    const tTs = rfc3339ToMs(lt?.t), tp = num(lt?.p);
    const lastTrade = tTs && tp !== null && tp > 0 ? { price: tp, size: num(lt?.s) ?? 0, timestamp: tTs } : null;
    if (quote) hasQuotes = true;
    if (lastTrade) hasTrades = true;
    const g = s.greeks ?? {};
    const greeks = { delta: num(g.delta), gamma: num(g.gamma), theta: num(g.theta), vega: num(g.vega) };
    if (greeks.delta !== null) hasGreeks = true;
    const iv = num(s.impliedVolatility);
    // Day volume only from a bar of the current New York trading date — a stale bar is not today's volume.
    const barTs = rfc3339ToMs(s.dailyBar?.t);
    const sameDay = barTs !== null && nyDate(barTs) === nyDate(receivedAt);
    rows.push({
      contract, timestamp: Math.max(qTs ?? 0, tTs ?? 0) || receivedAt,
      dayVolume: sameDay ? num(s.dailyBar?.v) : null,
      openInterest: c ? num(c.open_interest) : null,
      impliedVolatility: iv !== null && iv > 0 ? iv : null,
      greeks, lastTrade, quote, underlyingPrice, source: `${ALPACA_OPTIONS_PROVIDER_ID}:${feed}`,
    });
  }
  return { rows, rejected, mode: rows.length ? optionsFeedMode(feed) : "none", hasQuotes, hasTrades, hasGreeks };
}

export function normalizeAlpacaOptionTrades(json: unknown, feed: AlpacaOptionsFeed): { trades: OptionTrade[]; rejected: number } {
  const map = (json as { trades?: Record<string, AlpacaOptTrade[]> })?.trades;
  const trades: OptionTrade[] = [];
  let rejected = 0;
  if (!map || typeof map !== "object") return { trades, rejected };
  for (const [sym, list] of Object.entries(map)) {
    const c = parseOcc(sym);
    if (!c || !Array.isArray(list)) { rejected += Array.isArray(list) ? list.length : 1; continue; }
    for (const t of list) {
      const ts = rfc3339ToMs(t.t), p = num(t.p), s = num(t.s);
      if (!ts || p === null || p <= 0 || s === null || s <= 0) { rejected++; continue; }
      trades.push({ contractId: c.id, timestamp: ts, price: p, size: s, exchange: t.x, conditions: t.c ? [t.c] : undefined, sequence: `${t.t}|${t.x ?? ""}|${p}|${s}`, source: `${ALPACA_OPTIONS_PROVIDER_ID}:${feed}` });
    }
  }
  trades.sort((a, b) => a.timestamp - b.timestamp);
  return { trades, rejected };
}
