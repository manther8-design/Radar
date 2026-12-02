/**
 * SERVER-ONLY Massive REST client. Reads the API key from server environment
 * variables (never NEXT_PUBLIC_*), sends it as a Bearer header (not in the
 * URL), enforces a rate limit, a timeout and pagination caps, and never logs
 * the key.
 */
import { RateLimiter } from "@/lib/providers/registry";
import { ProviderError } from "@/lib/providers/types";

const DEFAULT_BASE = "https://api.massive.com";

export function massiveConfig() {
  const key = process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || "";
  const base = (process.env.MASSIVE_API_BASE || DEFAULT_BASE).replace(/\/+$/, "");
  const rps = Number(process.env.MASSIVE_MAX_REQUESTS_PER_SECOND || 5);
  return { configured: key.length > 0, key, base, rps: Number.isFinite(rps) && rps > 0 ? rps : 5 };
}

let limiter: RateLimiter | null = null;
function getLimiter(rps: number) {
  if (!limiter) limiter = new RateLimiter(Math.max(1, Math.ceil(rps)), rps);
  return limiter;
}

/** Strips anything that could carry credentials from a URL before it is surfaced. */
export function redactUrl(url: string): string {
  return url.replace(/([?&](apiKey|apikey|token)=)[^&]+/g, "$1***");
}

export async function massiveGet(pathAndQuery: string, opts: { timeoutMs?: number } = {}): Promise<unknown> {
  const cfg = massiveConfig();
  if (!cfg.configured) throw new ProviderError("Massive/Polygon API key not configured (MASSIVE_API_KEY)", "not-configured", 503);
  const lim = getLimiter(cfg.rps);
  const wait = lim.waitMs();
  if (wait > 2_000) throw new ProviderError("Local rate limit reached", "rate-limited", 429);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lim.tryTake();
  const url = pathAndQuery.startsWith("http") ? pathAndQuery : `${cfg.base}${pathAndQuery}`;
  // next_url from the vendor must stay on the vendor host.
  if (!url.startsWith(cfg.base)) throw new ProviderError("Refusing to follow a URL outside the provider host", "invalid-input", 400);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${cfg.key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
      cache: "no-store",
    });
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    throw new ProviderError(timeout ? "Provider request timed out" : "Provider unreachable", timeout ? "timeout" : "upstream", 504);
  }
  if (res.status === 401 || res.status === 403) throw new ProviderError("Provider rejected credentials or plan lacks this dataset", "unauthorized", res.status);
  if (res.status === 429) throw new ProviderError("Provider rate limit exceeded", "rate-limited", 429);
  if (!res.ok) throw new ProviderError(`Provider HTTP ${res.status} for ${redactUrl(new URL(url).pathname)}`, "upstream", 502);
  return res.json();
}

/** Follows next_url up to `maxPages`, concatenating `results`. */
export async function massiveGetAll(pathAndQuery: string, maxPages = 10): Promise<{ results: unknown[]; truncated: boolean }> {
  const all: unknown[] = [];
  let next: string | null = pathAndQuery;
  let pages = 0;
  while (next && pages < maxPages) {
    const json = (await massiveGet(next)) as { results?: unknown[]; next_url?: string };
    if (Array.isArray(json.results)) all.push(...json.results);
    next = json.next_url ?? null;
    pages++;
  }
  return { results: all, truncated: !!next };
}
