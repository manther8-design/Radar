/**
 * ThetaData (Theta Terminal v3, local REST) → internal option models.
 * Pure functions: tolerant of the documented response shapes (flat JSON rows,
 * {response:[...]}, nested {contract, data[]}, or CSV) because the terminal's
 * format has changed between versions. Missing fields stay null — never invented.
 */
import type { OptionChainRow, OptionQuote, OptionRight, OptionTrade } from "@/lib/options/types";
import { formatOcc, daysToExpiration } from "@/lib/options/occ";
import { computeGreeks } from "@/lib/options/greeks";

export const THETADATA_PROVIDER_ID = "thetadata";

export type ThetaRow = Record<string, unknown>;

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v.trim()) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Parse a CSV body with a header row into objects (no quoted commas in Theta output). */
export function parseThetaCsv(text: string): ThetaRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length);
  if (lines.length < 2) return [];
  const head = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  return lines.slice(1).map((l) => {
    const cells = l.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const o: ThetaRow = {};
    head.forEach((h, i) => { o[h] = cells[i]; });
    return o;
  });
}

/** Flatten any supported response shape into flat rows (contract fields merged into each tick). */
export function flattenThetaResponse(body: unknown): ThetaRow[] {
  if (typeof body === "string") {
    const t = body.trim();
    if (t.startsWith("[") || t.startsWith("{")) { try { return flattenThetaResponse(JSON.parse(t)); } catch { return []; } }
    return parseThetaCsv(t);
  }
  let list: unknown = body;
  if (list && typeof list === "object" && !Array.isArray(list)) {
    const o = list as Record<string, unknown>;
    list = o.response ?? o.data ?? o.results ?? [];
  }
  if (!Array.isArray(list)) return [];
  const out: ThetaRow[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (r.contract && typeof r.contract === "object" && Array.isArray(r.data)) {
      for (const d of r.data) if (d && typeof d === "object") out.push({ ...(r.contract as object), ...(d as object) });
    } else out.push(r);
  }
  return out;
}

/** Theta rights come as C/P, call/put or CALL/PUT. */
export function thetaRight(v: unknown): OptionRight | null {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "c" || s === "call") return "call";
  if (s === "p" || s === "put") return "put";
  return null;
}

/** 20260116 / "2026-01-16" / "20260116" → "2026-01-16". */
export function thetaExpiration(v: unknown): string | null {
  const s = String(v ?? "").trim();
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** v3 strikes are dollars; legacy v2 used thousandths (e.g. 170000 = $170). */
export function thetaStrike(v: unknown): number | null {
  const n = num(v);
  if (n === null || n <= 0) return null;
  return Number.isInteger(n) && n >= 20_000 ? n / 1000 : n;
}

/** Offset (minutes) of America/New_York at a UTC instant. */
function nyOffsetMinutes(utcMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(utcMs));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
  return Math.round((asUtc - utcMs) / 60_000);
}

/** New-York wall-clock (y,m,d,h,mi,s,ms) → epoch ms. */
export function nyWallToMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  const off1 = nyOffsetMinutes(guess - 5 * 3600_000);
  const t = guess - off1 * 60_000;
  const off2 = nyOffsetMinutes(t);
  return off2 === off1 ? t : guess - off2 * 60_000;
}

/** Row time: ISO "timestamp" (NY local unless it carries a zone) or date + ms_of_day. */
export function thetaRowTime(r: ThetaRow): number | null {
  const ts = r.timestamp ?? r.last_trade ?? r.time;
  if (typeof ts === "string" && ts.length >= 10) {
    if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(ts)) { const t = Date.parse(ts); return Number.isFinite(t) ? t : null; }
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?/.exec(ts);
    if (m) return nyWallToMs(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], m[7] ? Number(m[7].padEnd(3, "0")) : 0);
  }
  const date = String(r.date ?? "");
  const msOfDay = num(r.ms_of_day);
  const dm = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(date);
  if (dm && msOfDay !== null && msOfDay > 0) return nyWallToMs(+dm[1], +dm[2], +dm[3]) + msOfDay;
  return null;
}

interface Key { underlying: string; expiration: string; right: OptionRight; strike: number }
function rowKey(r: ThetaRow, underlying: string): Key | null {
  const expiration = thetaExpiration(r.expiration), right = thetaRight(r.right), strike = thetaStrike(r.strike);
  if (!expiration || !right || strike === null) return null;
  const sym = String(r.symbol ?? r.root ?? underlying).toUpperCase();
  return { underlying: sym || underlying, expiration, right, strike };
}
const k = (x: Key) => `${x.expiration}|${x.right}|${x.strike}`;

export interface ThetaNormalizedChain {
  rows: OptionChainRow[];
  rejected: number;
  hasQuotes: boolean;
  hasGreeks: boolean;
}

/**
 * Merge quote + OHLC (+ optional open interest) snapshots into chain rows.
 * Value plan has no trade snapshot: the day's last price comes from the OHLC
 * close (size 0 = unknown) and volume from the OHLC bar — snapshot-level only.
 */
export function normalizeThetaChain(
  input: { underlying: string; quotes: ThetaRow[]; ohlc: ThetaRow[]; openInterest?: ThetaRow[] },
  opts: { receivedAt: number; dteMin: number; dteMax: number; type?: OptionRight; underlyingPrice?: number | null },
): ThetaNormalizedChain {
  const und = input.underlying.toUpperCase();
  const src = THETADATA_PROVIDER_ID;
  const map = new Map<string, { key: Key; q?: ThetaRow; o?: ThetaRow; oi?: ThetaRow }>();
  let rejected = 0;
  const add = (rows: ThetaRow[], slot: "q" | "o" | "oi") => {
    for (const r of rows) {
      const key = rowKey(r, und);
      if (!key) { rejected++; continue; }
      const id = k(key);
      const cur = map.get(id) ?? { key };
      cur[slot] = r;
      map.set(id, cur);
    }
  };
  add(input.quotes, "q"); add(input.ohlc, "o"); add(input.openInterest ?? [], "oi");

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(opts.receivedAt));
  const rows: OptionChainRow[] = [];
  let hasQuotes = false, hasGreeks = false;
  for (const { key, q, o, oi } of map.values()) {
    if (opts.type && key.right !== opts.type) continue;
    const dte = daysToExpiration(key.expiration, opts.receivedAt);
    if (dte < opts.dteMin || dte > opts.dteMax) continue;
    // Adjusted roots (e.g. "XYZ1") have non-100 deliverables we can't verify here.
    if (/\d$/.test(key.underlying)) { rejected++; continue; }
    const id = formatOcc(key.underlying, key.expiration, key.right, key.strike);
    let quote: OptionQuote | null = null;
    if (q) {
      const bid = num(q.bid), ask = num(q.ask), t = thetaRowTime(q);
      if (bid !== null && ask !== null && ask > 0 && bid >= 0 && bid <= ask) {
        quote = { contractId: id, timestamp: t ?? opts.receivedAt, bid, ask, bidSize: num(q.bid_size) ?? 0, askSize: num(q.ask_size) ?? 0, source: src };
        hasQuotes = true;
      }
    }
    let dayVolume: number | null = null, lastTrade: OptionChainRow["lastTrade"] = null;
    if (o) {
      const t = thetaRowTime(o);
      const sameDay = t !== null && new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(t)) === today;
      const vol = num(o.volume), close = num(o.close);
      if (sameDay) {
        dayVolume = vol;
        if (close !== null && close > 0 && (vol ?? 0) > 0) lastTrade = { price: close, size: 0, timestamp: t! };
      }
    }
    // Value plan has no greeks: compute IV/greeks from the quote mid (labelled "calc").
    let greeks: OptionChainRow["greeks"] = { delta: null, gamma: null, theta: null, vega: null };
    let iv: number | null = null;
    const S = opts.underlyingPrice ?? null;
    if (S && quote && quote.bid > 0 && dte > 0.05) {
      const g = computeGreeks(key.right, (quote.bid + quote.ask) / 2, S, key.strike, dte / 365);
      if (g) { greeks = { delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega }; iv = g.iv; hasGreeks = true; }
    }
    rows.push({
      contract: { id, underlying: key.underlying, right: key.right, strike: key.strike, expiration: key.expiration, multiplier: 100 },
      timestamp: Math.max(quote?.timestamp ?? 0, lastTrade?.timestamp ?? 0) || opts.receivedAt,
      dayVolume,
      openInterest: oi ? num(oi.open_interest) : null,
      impliedVolatility: iv,
      greeks, greeksSource: iv !== null ? "calc" : undefined,
      lastTrade, quote, underlyingPrice: opts.underlyingPrice ?? null, source: src,
    });
  }
  return { rows, rejected, hasQuotes, hasGreeks };
}

/** Trade history rows (Standard+ plans) → OptionTrade, only after `sinceMs`. */
export function normalizeThetaTrades(rows: ThetaRow[], contractId: string, sinceMs: number): OptionTrade[] {
  const out: OptionTrade[] = [];
  for (const r of rows) {
    const t = thetaRowTime(r), price = num(r.price), size = num(r.size);
    if (t === null || t <= sinceMs || price === null || price <= 0 || size === null || size <= 0) continue;
    out.push({
      contractId, timestamp: t, price, size,
      exchange: (r.exchange as number | string | undefined) ?? undefined,
      conditions: r.condition !== undefined ? [r.condition as number | string] : undefined,
      sequence: (r.sequence as number | string | undefined) ?? `${t}-${price}-${size}`,
      source: THETADATA_PROVIDER_ID,
    });
  }
  return out.sort((a, b) => a.timestamp - b.timestamp);
}
