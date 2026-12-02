import { connection, NextRequest, NextResponse } from "next/server";
import { getYahooCrumb } from "@/lib/server/yahooOptions";
import { guardRequest } from "@/lib/server/apiGuard";

/**
 * Next earnings date for a symbol (Yahoo calendarEvents, cached 6h).
 * Returns earningsAt: null when Yahoo has no date — never estimated.
 */
const cache = new Map<string, { at: number; body: { symbol: string; earningsAt: number | null; earningsEndAt: number | null; source: string } }>();
const TTL = 6 * 3600_000;

export async function GET(req: NextRequest, ctx: { params: Promise<{ symbol: string }> }) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 60 });
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const { symbol } = await ctx.params;
  const ticker = decodeURIComponent(symbol).toUpperCase().trim();
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)) return NextResponse.json({ error: "Invalid symbol" }, { status: 400 });
  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body, { headers: { "Cache-Control": "no-store" } });
  const empty = { symbol: ticker, earningsAt: null, earningsEndAt: null, source: "yahoo" };
  try {
    const auth = await getYahooCrumb();
    if (!auth) return NextResponse.json({ ...empty, error: "Yahoo session unavailable" }, { status: 200 });
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=calendarEvents&crumb=${encodeURIComponent(auth.crumb)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", Accept: "application/json", Cookie: auth.cookie },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return NextResponse.json({ ...empty, error: `Yahoo HTTP ${res.status}` }, { status: 200 });
    const json = (await res.json()) as { quoteSummary?: { result?: Array<{ calendarEvents?: { earnings?: { earningsDate?: Array<{ raw?: number }> } } }> } };
    const dates = (json.quoteSummary?.result?.[0]?.calendarEvents?.earnings?.earningsDate ?? [])
      .map((d) => (typeof d.raw === "number" ? d.raw * 1000 : null))
      .filter((d): d is number => d !== null)
      .sort((a, b) => a - b);
    const future = dates.filter((d) => d >= Date.now() - 86_400_000);
    const body = { symbol: ticker, earningsAt: future[0] ?? null, earningsEndAt: future.length > 1 ? future[future.length - 1] : null, source: "yahoo" };
    cache.set(ticker, { at: Date.now(), body });
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ...empty, error: "Yahoo unreachable" }, { status: 200 });
  }
}
