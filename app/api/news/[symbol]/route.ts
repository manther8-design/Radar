import { connection, NextRequest, NextResponse } from "next/server";
import { analyzeNewsCatalysts, type RawNewsItem } from "@/lib/engine/v4/newsCatalyst";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ symbol: string }> },
) {
  await connection();
  const { symbol } = await ctx.params;
  const ticker = decodeURIComponent(symbol).toUpperCase().replace(/[^A-Z0-9.-]/g, "");
  if (!ticker) return NextResponse.json({ error: "Missing symbol" }, { status: 400 });

  try {
    const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(ticker)}&quotesCount=0&newsCount=10`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; stock-order-flow/4.0)",
        Accept: "application/json",
      },
      next: { revalidate: 0 },
    });
    if (!res.ok) {
      return NextResponse.json(analyzeNewsCatalysts(ticker, []), { headers: { "Cache-Control": "no-store" } });
    }
    const json = (await res.json()) as {
      news?: Array<{
        title?: string;
        publisher?: string;
        providerPublishTime?: number;
        link?: string;
      }>;
    };
    const items: RawNewsItem[] = (json.news ?? [])
      .filter((n) => Boolean(n.title))
      .map((n) => ({
        title: String(n.title),
        publisher: String(n.publisher ?? "News"),
        publishedAtMs: n.providerPublishTime ? Number(n.providerPublishTime) * 1000 : Date.now(),
        link: n.link,
      }));
    return NextResponse.json(analyzeNewsCatalysts(ticker, items), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(analyzeNewsCatalysts(ticker, []), { headers: { "Cache-Control": "no-store" } });
  }
}
