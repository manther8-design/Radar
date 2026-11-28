import { connection, NextRequest, NextResponse } from "next/server";
import { analyzeOptionsChain, type OptionDirectionFilter } from "@/lib/engine/v4/optionsEngine";
import { fetchSymbolOptionsReport } from "@/lib/server/yahooOptions";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ symbol: string }> },
) {
  await connection();
  const { symbol } = await ctx.params;
  const ticker = decodeURIComponent(symbol).toUpperCase().replace(/[^A-Z0-9.-]/g, "");
  const rawDir = req.nextUrl.searchParams.get("direction");
  const direction: OptionDirectionFilter = rawDir === "CALL" || rawDir === "PUT" ? rawDir : "ALL";
  const timing = req.nextUrl.searchParams.get("timing") ?? "EARLY";
  const selectedExp = req.nextUrl.searchParams.get("expiration") ?? "ALL";
  const rvPct = Number(req.nextUrl.searchParams.get("rv") ?? 35) || 35;

  if (!ticker) return NextResponse.json({ error: "Missing symbol" }, { status: 400 });

  try {
    const report = await fetchSymbolOptionsReport(ticker, { direction, selectedExp, timing, rvPct, maxExpirations: 5 });
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      analyzeOptionsChain(ticker, 0, direction, [], { realizedVolPct: rvPct, timing, selectedExpiration: selectedExp }),
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
