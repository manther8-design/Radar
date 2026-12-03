/**
 * SERVER-ONLY: ThetaData via the local Theta Terminal (v3 REST, default
 * http://127.0.0.1:25503/v3). No API key in the app — the terminal holds the
 * login. Value plan: quote / OHLC / open-interest snapshots (real-time).
 * Standard+: trade history for trade-level prints.
 */
import { ProviderError } from "@/lib/providers/types";
import type { OptionRight } from "@/lib/options/types";
import { alpacaConfig, alpacaGet } from "@/lib/providers/alpaca/server";
import { flattenThetaResponse, normalizeThetaChain, normalizeThetaTrades, type ThetaRow } from "./normalize";
import { parseOcc } from "@/lib/options/occ";

export type ThetaPlan = "value" | "standard" | "pro";

export function thetaConfig() {
  const enabled = process.env.THETADATA_ENABLED === "true";
  const baseUrl = (process.env.THETADATA_BASE_URL || "http://127.0.0.1:25503/v3").replace(/\/+$/, "");
  const p = (process.env.THETADATA_PLAN || "value").toLowerCase();
  const plan: ThetaPlan = p === "pro" ? "pro" : p === "standard" ? "standard" : "value";
  return { configured: enabled, baseUrl, plan, tradesAvailable: plan !== "value" };
}

export async function thetaGet(path: string, params: Record<string, string>, timeoutMs = 15_000): Promise<ThetaRow[]> {
  const cfg = thetaConfig();
  if (!cfg.configured) throw new ProviderError("ThetaData not enabled (THETADATA_ENABLED=true and Theta Terminal running)", "not-configured", 503);
  const q = new URLSearchParams({ ...params, format: "json" });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}?${q}`, { signal: ctrl.signal, cache: "no-store" });
  } catch (e) {
    const aborted = (e as Error)?.name === "AbortError";
    throw new ProviderError(aborted ? "Theta Terminal timeout" : "Theta Terminal not reachable — is it running?", aborted ? "timeout" : "upstream", 502);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  if (res.status === 472 || /no data/i.test(text.slice(0, 200)) && res.status >= 400) return []; // Theta "no data" answer
  if (res.status === 401 || res.status === 403 || /subscription|permission/i.test(text.slice(0, 300)) && res.status >= 400) {
    throw new ProviderError("ThetaData plan does not include this data", "unauthorized", 403);
  }
  if (res.status === 429) throw new ProviderError("ThetaData rate limited", "rate-limited", 429);
  if (!res.ok) {
    const detail = text.replace(/\s+/g, " ").trim().slice(0, 140);
    const hint = res.status === 503 ? "Theta Terminal not ready — still connecting/logging in, or data unavailable right now" : `ThetaData HTTP ${res.status}`;
    throw new ProviderError(detail ? `${hint} (${res.status}: ${detail})` : `${hint} (${res.status})`, "upstream", 502);
  }
  return flattenThetaResponse(text);
}

/** Open interest is published once a day: cache it. */
const oiCache = new Map<string, { at: number; rows: ThetaRow[] }>();
const OI_TTL_MS = 30 * 60_000;

export async function fetchThetaChain(underlying: string, opts: { dteMin: number; dteMax: number; type?: OptionRight }) {
  const base = { symbol: underlying, expiration: "*", max_dte: String(Math.ceil(opts.dteMax) + 1) };
  if (opts.type) Object.assign(base, { right: opts.type });
  const now = Date.now();
  // One failing endpoint (e.g. no OHLC bar yet before the open) must not hide the other.
  const [qr, or] = await Promise.allSettled([
    thetaGet("/option/snapshot/quote", base),
    thetaGet("/option/snapshot/ohlc", base),
  ]);
  if (qr.status === "rejected" && or.status === "rejected") throw qr.reason;
  const quotes = qr.status === "fulfilled" ? qr.value : [];
  const ohlc = or.status === "fulfilled" ? or.value : [];
  const partial = qr.status === "rejected" ? "quotes" : or.status === "rejected" ? "ohlc" : null;
  let openInterest: ThetaRow[] = [];
  let oiAvailable = true;
  const ck = `${underlying}|${base.max_dte}|${opts.type ?? ""}`;
  const c = oiCache.get(ck);
  if (c && now - c.at < OI_TTL_MS) { openInterest = c.rows; oiAvailable = c.rows.length > 0; }
  else {
    try {
      openInterest = await thetaGet("/option/snapshot/open_interest", base);
      oiCache.set(ck, { at: now, rows: openInterest });
      if (oiCache.size > 200) oiCache.delete(oiCache.keys().next().value as string);
    } catch {
      // Not in this plan (or temporarily down): don't retry every poll — remember for 30 min.
      oiAvailable = false;
      oiCache.set(ck, { at: now, rows: [] });
    }
  }
  // Underlying price: Alpaca latest trade when configured (Theta stock data is a separate subscription).
  let underlyingPrice: number | null = null;
  const a = alpacaConfig();
  if (a.configured) {
    try {
      const lt = (await alpacaGet("data", `/v2/stocks/${encodeURIComponent(underlying)}/trades/latest?feed=${a.stockFeed}`)) as { trade?: { p?: number } };
      underlyingPrice = typeof lt.trade?.p === "number" && lt.trade.p > 0 ? lt.trade.p : null;
    } catch { /* stays null */ }
  }
  const norm = normalizeThetaChain({ underlying, quotes, ohlc, openInterest }, { receivedAt: Date.now(), dteMin: opts.dteMin, dteMax: opts.dteMax, type: opts.type, underlyingPrice });
  return { ...norm, oiAvailable, partial };
}

/** Trade prints for one contract since `sinceMs` (Standard/Pro plans only). */
export async function fetchThetaOptionTrades(contractId: string, sinceMs: number) {
  const cfg = thetaConfig();
  if (!cfg.tradesAvailable) throw new ProviderError("ThetaData Value plan has no trade-level prints (snapshot volume only)", "unauthorized", 403);
  const c = parseOcc(contractId);
  if (!c) throw new ProviderError("Invalid option contract", "invalid-input", 400);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()).replaceAll("-", "");
  const rows = await thetaGet("/option/history/trade", {
    symbol: c.underlying, expiration: c.expiration.replaceAll("-", ""), strike: String(c.strike), right: c.right, date,
  });
  return normalizeThetaTrades(rows, c.id, sinceMs);
}
