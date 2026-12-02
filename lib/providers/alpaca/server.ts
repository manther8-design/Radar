/**
 * SERVER-ONLY Alpaca REST client. Keys come from server environment variables
 * and are sent as Alpaca auth headers; they never reach the browser or URLs.
 */
import { RateLimiter } from "@/lib/providers/registry";
import { ProviderError } from "@/lib/providers/types";
import type { AlpacaOptionsFeed, AlpacaStockFeed } from "./normalize";

export function alpacaConfig() {
  const keyId = process.env.ALPACA_API_KEY_ID || "";
  const secret = process.env.ALPACA_API_SECRET_KEY || "";
  const optionsFeed: AlpacaOptionsFeed = process.env.ALPACA_OPTIONS_FEED === "opra" ? "opra" : "indicative";
  const stockFeed: AlpacaStockFeed = process.env.ALPACA_STOCK_FEED === "sip" ? "sip" : "iex";
  const paper = process.env.ALPACA_PAPER !== "false";
  const rpm = Number(process.env.ALPACA_MAX_REQUESTS_PER_MINUTE || (optionsFeed === "opra" ? 1000 : 180));
  return {
    configured: keyId.length > 0 && secret.length > 0,
    keyId, secret, optionsFeed, stockFeed,
    dataBase: (process.env.ALPACA_DATA_BASE || "https://data.alpaca.markets").replace(/\/+$/, ""),
    tradingBase: (process.env.ALPACA_TRADING_BASE || (paper ? "https://paper-api.alpaca.markets" : "https://api.alpaca.markets")).replace(/\/+$/, ""),
    streamBase: (process.env.ALPACA_STREAM_BASE || "wss://stream.data.alpaca.markets").replace(/\/+$/, ""),
    rpm: Number.isFinite(rpm) && rpm > 0 ? rpm : 180,
  };
}

let limiter: RateLimiter | null = null;

export async function alpacaGet(base: "data" | "trading", pathAndQuery: string, timeoutMs = 12_000): Promise<unknown> {
  const cfg = alpacaConfig();
  if (!cfg.configured) throw new ProviderError("Alpaca keys not configured (ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY)", "not-configured", 503);
  if (!limiter) limiter = new RateLimiter(Math.max(5, Math.floor(cfg.rpm / 6)), cfg.rpm / 60);
  const wait = limiter.waitMs();
  if (wait > 3_000) throw new ProviderError("Local rate limit reached", "rate-limited", 429);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  limiter.tryTake();
  const host = base === "data" ? cfg.dataBase : cfg.tradingBase;
  let res: Response;
  try {
    res = await fetch(`${host}${pathAndQuery}`, {
      headers: { "APCA-API-KEY-ID": cfg.keyId, "APCA-API-SECRET-KEY": cfg.secret, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    throw new ProviderError(timeout ? "Alpaca request timed out" : "Alpaca unreachable", timeout ? "timeout" : "upstream", 504);
  }
  if (res.status === 401) throw new ProviderError("Alpaca rejected the API keys", "unauthorized", 401);
  if (res.status === 403) throw new ProviderError("Alpaca subscription does not include this data (e.g. OPRA feed needs a paid plan)", "unauthorized", 403);
  if (res.status === 429) throw new ProviderError("Alpaca rate limit exceeded", "rate-limited", 429);
  if (!res.ok) throw new ProviderError(`Alpaca HTTP ${res.status}`, "upstream", 502);
  return res.json();
}

/** Follow next_page_token / page_token up to maxPages. */
export async function alpacaGetPaged<T>(base: "data" | "trading", path: string, params: URLSearchParams, pick: (json: unknown) => T[], maxPages = 10): Promise<{ items: T[]; truncated: boolean; pages: unknown[] }> {
  const items: T[] = [];
  const pages: unknown[] = [];
  let token: string | null = null;
  let n = 0;
  do {
    const q = new URLSearchParams(params);
    if (token) q.set("page_token", token);
    const json = (await alpacaGet(base, `${path}?${q}`)) as { next_page_token?: string | null; page_token?: string | null };
    pages.push(json);
    items.push(...pick(json));
    const next = json.next_page_token ?? json.page_token ?? null;
    token = next && next !== token ? next : null; // stop if the API echoes the same token
    n++;
  } while (token && n < maxPages);
  return { items, truncated: !!token, pages };
}
