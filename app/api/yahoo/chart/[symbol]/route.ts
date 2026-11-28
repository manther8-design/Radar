import { connection, NextRequest, NextResponse } from "next/server";

/** Server-side Yahoo chart proxy (avoids browser CORS + sets a real UA). */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ symbol: string }> },
) {
  await connection();
  const { symbol } = await ctx.params;
  const ticker = decodeURIComponent(symbol).toUpperCase().replace(/[^A-Z0-9.^=-]/g, "");
  if (!ticker) {
    return NextResponse.json({ error: "Missing symbol" }, { status: 400 });
  }

  const interval = req.nextUrl.searchParams.get("interval") ?? "1m";
  const range = req.nextUrl.searchParams.get("range") ?? "1d";
  const url =
    `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}` +
    `?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}&includePrePost=true`;

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; stock-order-flow/2.2)",
        Accept: "application/json",
      },
      next: { revalidate: 0 },
    });
    const body = await res.text();
    return new NextResponse(body, {
      status: res.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
