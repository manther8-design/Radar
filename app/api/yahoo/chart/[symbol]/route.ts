import { connection, NextRequest, NextResponse } from "next/server";

/** Cached Yahoo chart proxy. Deduplicates simultaneous requests and returns stale cache on upstream failures. */
type CacheItem = { expiresAt: number; staleUntil: number; body: unknown };
type PendingItem = Promise<unknown>;
const CACHE_TTL_MS = 20_000;
const STALE_TTL_MS = 5 * 60_000;
const cache = new Map<string, CacheItem>();
const pending = new Map<string, PendingItem>();
const ALLOWED_INTERVALS = new Set(["1m", "2m", "5m", "15m", "30m", "60m", "90m", "1h", "1d", "5d", "1wk", "1mo"]);
const ALLOWED_RANGES = new Set(["1d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "max"]);

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...extraHeaders } });
}


export async function GET(req: NextRequest, ctx: { params: Promise<{ symbol: string }> }) {
  await connection();
  const { symbol } = await ctx.params;
  const ticker = symbol.toUpperCase().trim();
  if (!/^[A-Z0-9.^=_-]{1,24}$/.test(ticker)) return json({ error: "Invalid symbol" }, 400);

  const requestedInterval = req.nextUrl.searchParams.get("interval") ?? "1m";
  const requestedRange = req.nextUrl.searchParams.get("range") ?? "1d";
  const interval = ALLOWED_INTERVALS.has(requestedInterval) ? requestedInterval : "1m";
  const range = ALLOWED_RANGES.has(requestedRange) ? requestedRange : "1d";
  const key = `${ticker}|${interval}|${range}`;
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) {
    return json(cached.body, 200, { "X-Data-Cache": "HIT" });
  }
  let job = pending.get(key);
  if (!job) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=true`;
    job = (async () => {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; stock-order-flow/2.3)", Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
      const body: unknown = await res.json();
      const root = body as { chart?: { error?: unknown; result?: unknown[] } };
      if (root.chart?.error || !root.chart?.result?.length) throw new Error("Yahoo returned no chart data");
      cache.set(key, { body, expiresAt: Date.now() + CACHE_TTL_MS, staleUntil: Date.now() + STALE_TTL_MS });
      return body;
    })();
    pending.set(key, job);
  }
  try {
    const body = await job;
    return json(body, 200, { "X-Data-Cache": "MISS" });
  } catch (error) {
    if (cached && cached.staleUntil > Date.now()) {
      return json(cached.body, 200, { "X-Data-Cache": "STALE", "X-Data-Warning": "Upstream failed; stale data returned" });
    }
    return json({ error: error instanceof Error ? error.message : String(error) }, 502, { "X-Data-Cache": "ERROR" });
  } finally {
    pending.delete(key);
  }
}
