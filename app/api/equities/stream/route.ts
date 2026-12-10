import { connection, NextRequest, NextResponse } from "next/server";
import { alpacaStockHub, type HubEvent } from "@/lib/server/alpacaStockHub";
import { alpacaConfig } from "@/lib/providers/alpaca/server";
import { guardRequest } from "@/lib/server/apiGuard";

/**
 * Server-Sent Events relay of Alpaca stock trades + quotes for one symbol.
 * The browser never holds the Alpaca keys.
 */
// cacheComponents is enabled: no route segment config; `await connection()` marks the route dynamic.

export async function GET(req: NextRequest) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 30 });
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "").toUpperCase().trim();
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol)) return NextResponse.json({ error: "Invalid symbol" }, { status: 400 });
  if (!alpacaConfig().configured) return NextResponse.json({ status: "NO_LIVE_DATA", error: "Alpaca not configured" }, { status: 503 });

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (event: string, data: unknown) => {
        try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { /* closed */ }
      };
      // The open chart: trades + quotes, first claim on the plan's symbol budget.
      const unsubscribe = alpacaStockHub().subscribe(symbol, (e: HubEvent) => {
        if (e.type === "status") write("status", e);
        else if (e.type === "trade" && e.trade.symbol === symbol) write("trade", e.trade);
        else if (e.type === "quote" && e.quote.symbol === symbol) write("quote", e.quote);
      }, { quotes: true, priority: 2 });
      const ping = setInterval(() => write("ping", { t: Date.now() }), 15_000);
      cleanup = () => { clearInterval(ping); unsubscribe(); try { controller.close(); } catch { /* already closed */ } };
      req.signal.addEventListener("abort", () => cleanup?.());
    },
    cancel() { cleanup?.(); },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
}
