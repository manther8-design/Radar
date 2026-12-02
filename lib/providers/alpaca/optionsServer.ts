/** SERVER-ONLY: Alpaca options chain + trades fetchers returning internal models. */
import { alpacaConfig, alpacaGet, alpacaGetPaged } from "./server";
import { normalizeAlpacaOptionChain, normalizeAlpacaOptionTrades, toAlpacaOptionSymbol, type AlpacaNormalizedChain } from "./normalize";
import { ProviderError } from "@/lib/providers/types";

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Contract reference data (OI is end-of-day, size is static): cache 30 min to save rate limit. */
const contractsCache = new Map<string, { at: number; items: Array<Record<string, unknown>> }>();
const CONTRACTS_TTL_MS = 30 * 60_000;

export async function fetchAlpacaChain(underlying: string, opts: { dteMin: number; dteMax: number; type?: "call" | "put"; maxPages: number }): Promise<AlpacaNormalizedChain & { truncated: boolean; feed: string; contractsAvailable: boolean }> {
  const cfg = alpacaConfig();
  const now = Date.now();
  const gte = iso(now + Math.max(0, opts.dteMin - 1) * 86_400_000), lte = iso(now + (opts.dteMax + 1) * 86_400_000);

  // Reference data (open interest, contract size). Optional: without it OI stays null.
  const cq = new URLSearchParams({ underlying_symbols: underlying, expiration_date_gte: gte, expiration_date_lte: lte, status: "active", limit: "10000" });
  if (opts.type) cq.set("type", opts.type);
  let contracts: Array<Record<string, unknown>> = [];
  let contractsAvailable = true;
  const ckey = cq.toString();
  const cached = contractsCache.get(ckey);
  try {
    if (cached && now - cached.at < CONTRACTS_TTL_MS) contracts = cached.items;
    else {
      contracts = (await alpacaGetPaged("trading", "/v2/options/contracts", cq, (j) => ((j as { option_contracts?: Array<Record<string, unknown>> }).option_contracts ?? []), 5)).items;
      contractsCache.set(ckey, { at: now, items: contracts });
      if (contractsCache.size > 200) contractsCache.delete(contractsCache.keys().next().value as string);
    }
  } catch (e) {
    if (e instanceof ProviderError && e.kind === "not-configured") throw e;
    contractsAvailable = false;
  }

  const sq = new URLSearchParams({ feed: cfg.optionsFeed, limit: "1000", expiration_date_gte: gte, expiration_date_lte: lte });
  if (opts.type) sq.set("type", opts.type);
  const paged = await alpacaGetPaged("data", `/v1beta1/options/snapshots/${encodeURIComponent(underlying)}`, sq, (j) => Object.entries((j as { snapshots?: Record<string, unknown> }).snapshots ?? {}), opts.maxPages);
  const snapshots = Object.fromEntries(paged.items);

  let underlyingPrice: number | null = null;
  try {
    const lt = (await alpacaGet("data", `/v2/stocks/${encodeURIComponent(underlying)}/trades/latest?feed=${cfg.stockFeed}`)) as { trade?: { p?: number } };
    underlyingPrice = typeof lt.trade?.p === "number" && lt.trade.p > 0 ? lt.trade.p : null;
  } catch { /* unknown underlying price stays null */ }

  const norm = normalizeAlpacaOptionChain({ snapshots }, contracts as never, Date.now(), cfg.optionsFeed, underlyingPrice);
  return { ...norm, truncated: paged.truncated, feed: cfg.optionsFeed, contractsAvailable };
}

export async function fetchAlpacaOptionTrades(contractId: string, sinceMs: number) {
  const cfg = alpacaConfig();
  const now = Date.now();
  // Without OPRA, Alpaca only serves trades older than 15 minutes (end defaults to now-15m).
  // A start inside the last 15 minutes would return nothing, so look back further; duplicates are de-duplicated downstream.
  const start = cfg.optionsFeed === "opra" ? sinceMs + 1 : Math.min(sinceMs + 1, now - 30 * 60_000);
  const q = new URLSearchParams({ symbols: toAlpacaOptionSymbol(contractId), start: new Date(start).toISOString(), limit: "1000", sort: "asc" });
  const paged = await alpacaGetPaged("data", "/v1beta1/options/trades", q, (j) => [j], 3);
  const trades = paged.pages.flatMap((p) => normalizeAlpacaOptionTrades(p, cfg.optionsFeed).trades);
  return { trades, feed: cfg.optionsFeed, delayed: cfg.optionsFeed !== "opra" };
}
