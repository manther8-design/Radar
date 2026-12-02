import { connection, NextRequest, NextResponse } from "next/server";
import { massiveConfig } from "@/lib/providers/options/massiveServer";
import { guardRequest } from "@/lib/server/apiGuard";
import { alpacaConfig } from "@/lib/providers/alpaca/server";
import { activeOptionsProvider, providerTestMode } from "@/lib/providers/options/select";
import { alpacaStockHub } from "@/lib/server/alpacaStockHub";
import { thetaConfig } from "@/lib/providers/thetadata/server";

/** Which providers are configured. Booleans only — never key material. */
export async function GET(req: NextRequest) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 60 });
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const m = massiveConfig();
  const a = alpacaConfig();
  const t = thetaConfig();
  const active = activeOptionsProvider();
  return NextResponse.json({
    activeOptionsProvider: active,
    testMode: providerTestMode(active),
    options: [{
      id: "thetadata-options", label: `ThetaData (${t.plan})`, configured: t.configured,
      capabilities: t.tradesAvailable ? ["options-chain", "options-trades"] : ["options-chain"],
      coverageNote: t.tradesAvailable ? "Real-time OPRA via local Theta Terminal: snapshots + trade prints." : "Real-time OPRA snapshots via local Theta Terminal (Value): volume deltas, no trade-level prints.",
    }, {
      id: "alpaca-options", label: `Alpaca Options (${a.optionsFeed})`, configured: a.configured,
      capabilities: ["options-chain", "options-trades"],
      coverageNote: a.optionsFeed === "opra" ? "Real-time OPRA (paid)." : "INDICATIVE (free): derived quotes, trades delayed 15 min — TEST mode only.",
    }, {
      id: "massive-options", label: "Massive (Polygon) Options", configured: m.configured,
      capabilities: ["options-chain", "options-trades", "options-quotes"],
      coverageNote: "OPRA-derived data; real-time vs 15-min delayed and quote/trade availability depend on the plan. The app reads the timeframe field and labels DELAYED data.",
    }],
    equities: [
      { id: "alpaca-stocks", configured: a.configured, clientEnabled: process.env.NEXT_PUBLIC_ALPACA_ENABLED === "true", capabilities: ["equity-trades", "equity-quotes"], feed: a.stockFeed, coverageNote: a.stockFeed === "sip" ? "SIP — all US exchanges." : "IEX only — single venue, not consolidated.", stream: alpacaStockHub().status() },
      { id: "finnhub-stocks", configured: !!process.env.NEXT_PUBLIC_FINNHUB_API_KEY, capabilities: ["equity-trades"], coverageNote: "Trade prints only; side inferred by tick rule." },
      { id: "polygon-stocks", configured: !!process.env.NEXT_PUBLIC_POLYGON_API_KEY, capabilities: ["equity-trades", "equity-quotes"], coverageNote: "IEX (single venue) or SIP (consolidated) depending on plan — set NEXT_PUBLIC_EQUITY_COVERAGE." },
    ],
    accessTokenRequired: !!process.env.APP_ACCESS_TOKEN,
    checkedAt: Date.now(),
  }, { headers: { "Cache-Control": "no-store" } });
}
