/**
 * Massive (formerly Polygon.io) options adapter — payload normalizers.
 *
 * Pure functions: vendor JSON → internal OptionChainRow / OptionTrade /
 * OptionQuote. Missing fields stay null (e.g. last_quote / last_trade are only
 * returned when the plan includes quotes / trades). Nothing is invented.
 */
import { parseOcc } from "@/lib/options/occ";
import type { OptionChainRow, OptionQuote, OptionTrade, DataFeedMode } from "@/lib/options/types";

export const MASSIVE_PROVIDER_ID = "massive-options";

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Vendor timestamps are Unix nanoseconds (sometimes ms). Normalize to ms. */
export function toMillis(v: unknown): number | null {
  const n = num(v);
  if (n === null || n <= 0) return null;
  if (n > 1e17) return Math.floor(n / 1e6); // ns
  if (n > 1e14) return Math.floor(n / 1e3); // µs
  if (n > 1e11) return Math.floor(n); // ms
  return Math.floor(n * 1000); // s
}

interface MassiveSnapshotResult {
  details?: { ticker?: string; contract_type?: string; strike_price?: number; expiration_date?: string; shares_per_contract?: number };
  day?: { volume?: number; last_updated?: number };
  open_interest?: number;
  implied_volatility?: number;
  greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number };
  last_quote?: { bid?: number; ask?: number; bid_size?: number; ask_size?: number; last_updated?: number; timeframe?: string };
  last_trade?: { price?: number; size?: number; sip_timestamp?: number; timeframe?: string };
  underlying_asset?: { price?: number; ticker?: string; last_updated?: number; timeframe?: string };
}

export interface NormalizedChain {
  rows: OptionChainRow[];
  rejected: number;
  /** "delayed" when any result reports a DELAYED timeframe. */
  mode: DataFeedMode;
  hasQuotes: boolean;
  hasTrades: boolean;
  hasGreeks: boolean;
}

export function normalizeMassiveChain(json: unknown, receivedAt: number): NormalizedChain {
  const results = (json as { results?: MassiveSnapshotResult[] })?.results;
  const rows: OptionChainRow[] = [];
  let rejected = 0, delayed = false, hasQuotes = false, hasTrades = false, hasGreeks = false;
  if (!Array.isArray(results)) return { rows, rejected, mode: "none", hasQuotes, hasTrades, hasGreeks };
  for (const r of results) {
    const d = r.details ?? {};
    // Standard contracts are 100 shares. Adjusted contracts (OCC root ending in a digit, e.g. "AAPL1")
    // must carry an explicit multiplier; without it the contract is rejected rather than guessed.
    const probe = d.ticker ? parseOcc(d.ticker) : null;
    const declared = num(d.shares_per_contract);
    const multiplier = declared ?? (probe && /\d$/.test(probe.underlying) ? NaN : 100);
    const parsed = probe ? { ...probe, multiplier } : null;
    if (parsed && !(parsed.multiplier > 0)) { rejected++; continue; }
    if (!parsed) { rejected++; continue; }
    // Cross-check OCC fields against vendor details; inconsistency → reject rather than guess.
    const strike = num(d.strike_price);
    const right = d.contract_type === "call" || d.contract_type === "put" ? d.contract_type : null;
    if ((strike !== null && Math.abs(strike - parsed.strike) > 1e-6) || (right && right !== parsed.right) || (d.expiration_date && d.expiration_date !== parsed.expiration)) { rejected++; continue; }
    const lq = r.last_quote;
    const qTs = toMillis(lq?.last_updated);
    const bid = num(lq?.bid), ask = num(lq?.ask);
    const quote: OptionQuote | null = lq && qTs && ask !== null && ask > 0 && bid !== null && bid >= 0 && bid <= ask
      ? { contractId: parsed.id, timestamp: qTs, bid, ask, bidSize: num(lq.bid_size) ?? 0, askSize: num(lq.ask_size) ?? 0, source: MASSIVE_PROVIDER_ID }
      : null;
    const lt = r.last_trade;
    const ltTs = toMillis(lt?.sip_timestamp);
    const ltPrice = num(lt?.price), ltSize = num(lt?.size);
    const lastTrade = lt && ltTs && ltPrice !== null && ltPrice > 0 ? { price: ltPrice, size: ltSize ?? 0, timestamp: ltTs } : null;
    if (quote) hasQuotes = true;
    if (lastTrade) hasTrades = true;
    if ([lq?.timeframe, lt?.timeframe, r.underlying_asset?.timeframe].some((tf) => tf === "DELAYED")) delayed = true;
    const g = r.greeks ?? {};
    const greeks = { delta: num(g.delta), gamma: num(g.gamma), theta: num(g.theta), vega: num(g.vega) };
    if (greeks.delta !== null) hasGreeks = true;
    const iv = num(r.implied_volatility);
    rows.push({
      contract: parsed,
      timestamp: Math.max(qTs ?? 0, ltTs ?? 0, toMillis(r.day?.last_updated) ?? 0) || receivedAt,
      dayVolume: num(r.day?.volume),
      openInterest: num(r.open_interest),
      impliedVolatility: iv !== null && iv > 0 ? iv : null,
      greeks,
      lastTrade,
      quote,
      underlyingPrice: num(r.underlying_asset?.price),
      source: MASSIVE_PROVIDER_ID,
    });
  }
  return { rows, rejected, mode: rows.length ? (delayed ? "delayed" : "live") : "none", hasQuotes, hasTrades, hasGreeks };
}

interface MassiveTrade { price?: number; size?: number; sip_timestamp?: number; participant_timestamp?: number; exchange?: number; conditions?: number[]; sequence_number?: number; id?: string }
interface MassiveQuote { bid_price?: number; ask_price?: number; bid_size?: number; ask_size?: number; sip_timestamp?: number; sequence_number?: number }

export function normalizeMassiveTrades(json: unknown, contractId: string): { trades: OptionTrade[]; rejected: number } {
  const results = (json as { results?: MassiveTrade[] })?.results;
  const trades: OptionTrade[] = [];
  let rejected = 0;
  if (!Array.isArray(results)) return { trades, rejected };
  for (const r of results) {
    const ts = toMillis(r.sip_timestamp ?? r.participant_timestamp);
    const price = num(r.price), size = num(r.size);
    if (!ts || price === null || price <= 0 || size === null || size <= 0) { rejected++; continue; }
    trades.push({
      contractId, timestamp: ts, price, size, exchange: r.exchange, conditions: r.conditions,
      // sip ns timestamp + exchange is unique enough when no sequence number is supplied
      sequence: r.sequence_number ?? r.id ?? `${r.sip_timestamp}-${r.exchange ?? ""}-${size}-${price}`,
      source: MASSIVE_PROVIDER_ID,
    });
  }
  trades.sort((a, b) => a.timestamp - b.timestamp);
  return { trades, rejected };
}

export function normalizeMassiveQuotes(json: unknown, contractId: string): { quotes: OptionQuote[]; rejected: number } {
  const results = (json as { results?: MassiveQuote[] })?.results;
  const quotes: OptionQuote[] = [];
  let rejected = 0;
  if (!Array.isArray(results)) return { quotes, rejected };
  for (const r of results) {
    const ts = toMillis(r.sip_timestamp);
    const bid = num(r.bid_price), ask = num(r.ask_price);
    if (!ts || ask === null || ask <= 0 || bid === null || bid < 0 || bid > ask) { rejected++; continue; }
    quotes.push({ contractId, timestamp: ts, bid, ask, bidSize: num(r.bid_size) ?? 0, askSize: num(r.ask_size) ?? 0, source: MASSIVE_PROVIDER_ID });
  }
  quotes.sort((a, b) => a.timestamp - b.timestamp);
  return { quotes, rejected };
}

/** Validates a user-supplied underlying / option ticker before it reaches a vendor URL. */
export function isValidUnderlying(s: string): boolean {
  return /^[A-Z][A-Z0-9.]{0,9}$/.test(s);
}
export function isValidOptionTicker(s: string): boolean {
  return parseOcc(s) !== null;
}
