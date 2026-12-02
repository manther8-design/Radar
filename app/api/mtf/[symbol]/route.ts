import { connection, NextRequest, NextResponse } from "next/server";
import { parseYahooChart } from "@/lib/engine/watchSnapshot";
import { aggregateBars, evaluateMtfConfluence } from "@/lib/engine/v4/mtfConfluence";
import type { SeedBar } from "@/lib/engine/historySeed";

async function fetchYahooBars(ticker: string, interval: string, range: string): Promise<SeedBar[]> {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${interval}&range=${range}&includePrePost=true`;
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; stock-order-flow/4.0)",
        Accept: "application/json",
      },
      next: { revalidate: 0 },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as unknown;
    return parseYahooChart(json).bars;
  } catch {
    return [];
  }
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ symbol: string }> },
) {
  await connection();
  const { symbol } = await ctx.params;
  const ticker = decodeURIComponent(symbol).toUpperCase().replace(/[^A-Z0-9.^=-]/g, "");
  if (!ticker) return NextResponse.json({ error: "Missing symbol" }, { status: 400 });

  // Fetch 4 base resolutions in parallel and aggregate cleanly into all 8 timeframes
  const [b1m, b5m, b1h, b1d] = await Promise.all([
    fetchYahooBars(ticker, "1m", "1d"),
    fetchYahooBars(ticker, "5m", "5d"),
    fetchYahooBars(ticker, "60m", "3mo"),
    fetchYahooBars(ticker, "1d", "2y"),
  ]);

  const report = evaluateMtfConfluence(ticker, {
    "1m": b1m,
    "5m": b5m,
    "15m": aggregateBars(b5m, 15 * 60_000),
    "30m": aggregateBars(b5m, 30 * 60_000),
    "1h": b1h,
    "4h": aggregateBars(b1h, 4 * 3_600_000),
    "1d": b1d,
    "1w": aggregateBars(b1d, 7 * 86_400_000),
  });

  return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
}
