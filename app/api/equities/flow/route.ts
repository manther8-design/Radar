import { connection, NextRequest, NextResponse } from "next/server";
import { underlyingFlowService } from "@/lib/server/underlyingFlowService";
import { alpacaConfig } from "@/lib/providers/alpaca/server";
import { guardRequest } from "@/lib/server/apiGuard";

/**
 * Live equity order-flow summaries for the options watchlist (server-side
 * engines over the Alpaca stream). A symbol returns null until real prints
 * arrive — nothing is estimated.
 */
export async function GET(req: NextRequest) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 120 });
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  if (!alpacaConfig().configured) return NextResponse.json({ status: "NO_LIVE_DATA", flows: {} }, { status: 503 });
  const symbols = (req.nextUrl.searchParams.get("symbols") ?? "")
    .split(",").map((s: string) => s.trim().toUpperCase()).filter((s: string) => /^[A-Z][A-Z0-9.]{0,9}$/.test(s)).slice(0, 25);
  if (!symbols.length) return NextResponse.json({ error: "symbols required" }, { status: 400 });
  const svc = underlyingFlowService();
  svc.ensure(symbols);
  return NextResponse.json({ status: "OK", feed: alpacaConfig().stockFeed, flows: svc.summaries(symbols), stream: svc.status() }, { headers: { "Cache-Control": "no-store" } });
}
