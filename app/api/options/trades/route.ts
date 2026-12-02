import { connection, NextRequest, NextResponse } from "next/server";
import { massiveGet } from "@/lib/providers/options/massiveServer";
import { normalizeMassiveQuotes, normalizeMassiveTrades, isValidOptionTicker, MASSIVE_PROVIDER_ID } from "@/lib/providers/options/massive";
import { parseOcc } from "@/lib/options/occ";
import { ProviderError } from "@/lib/providers/types";
import { guardRequest } from "@/lib/server/apiGuard";
import { activeOptionsProvider, providerTestMode } from "@/lib/providers/options/select";
import { fetchAlpacaOptionTrades } from "@/lib/providers/alpaca/optionsServer";
import { ALPACA_OPTIONS_PROVIDER_ID } from "@/lib/providers/alpaca/normalize";
import { fetchThetaOptionTrades } from "@/lib/providers/thetadata/server";
import { THETADATA_PROVIDER_ID } from "@/lib/providers/thetadata/normalize";

/**
 * Trade prints + quotes for one option contract since `since` (ms).
 * Quotes in the same interval let the client classify each print against the
 * quote that was live at that moment (no look-ahead).
 */
function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: NextRequest) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 240 });
  if (!guard.ok) return json({ status: "ERROR", message: guard.error }, guard.status);
  const contract = (req.nextUrl.searchParams.get("contract") ?? "").toUpperCase();
  if (!isValidOptionTicker(contract)) return json({ status: "ERROR", message: "Invalid option contract" }, 400);
  const provider = activeOptionsProvider();
  if (!provider) return json({ status: "NO_LIVE_DATA", trades: [], quotes: [], message: "No options data provider configured." }, 503);
  const id = parseOcc(contract)!.id;
  const now = Date.now();
  const sinceRaw = Number(req.nextUrl.searchParams.get("since"));
  const since = Number.isFinite(sinceRaw) && sinceRaw > now - 6 * 3600_000 && sinceRaw < now ? sinceRaw : now - 15 * 60_000;
  if (provider === "thetadata") {
    const t0 = Date.now();
    try {
      const trades = await fetchThetaOptionTrades(id, since);
      return json({ status: "LIVE", provider: THETADATA_PROVIDER_ID, testMode: false, contract: id, since, fetchedAt: Date.now(), latencyMs: Date.now() - t0, trades, quotes: [], quotesUnavailable: true });
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError("Unexpected provider error", "upstream", 502);
      return json({ status: "ERROR", provider: THETADATA_PROVIDER_ID, kind: pe.kind, message: pe.message, trades: [], quotes: [] }, pe.status);
    }
  }
  if (provider === "alpaca") {
    const t0 = Date.now();
    try {
      const r = await fetchAlpacaOptionTrades(id, since);
      // Alpaca exposes no historical option quotes here: prints are classified by tick rule (marked as such).
      return json({ status: r.delayed ? "DELAYED" : "LIVE", provider: ALPACA_OPTIONS_PROVIDER_ID, feed: r.feed, testMode: providerTestMode(provider), contract: id, since, fetchedAt: Date.now(), latencyMs: Date.now() - t0, trades: r.trades, quotes: [], quotesUnavailable: true });
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError("Unexpected provider error", "upstream", 502);
      return json({ status: "ERROR", kind: pe.kind, message: pe.message, trades: [], quotes: [] }, pe.status);
    }
  }
  const ns = (ms: number) => `${BigInt(Math.floor(ms)) * BigInt(1_000_000)}`;
  const tq = new URLSearchParams({ "timestamp.gt": ns(since), order: "asc", sort: "timestamp", limit: "1000" });
  const qq = new URLSearchParams({ "timestamp.gte": ns(since - 5_000), order: "asc", sort: "timestamp", limit: "5000" });
  const t0 = Date.now();
  try {
    const [tj, qj] = await Promise.all([
      massiveGet(`/v3/trades/${encodeURIComponent(id)}?${tq}`),
      massiveGet(`/v3/quotes/${encodeURIComponent(id)}?${qq}`).catch((e) => (e instanceof ProviderError && e.kind === "unauthorized" ? { results: [], quotesUnavailable: true } : Promise.reject(e))),
    ]);
    const t = normalizeMassiveTrades(tj, id);
    const q = normalizeMassiveQuotes(qj, id);
    return json({
      status: "LIVE", provider: MASSIVE_PROVIDER_ID, contract: id, since, fetchedAt: Date.now(), latencyMs: Date.now() - t0,
      trades: t.trades, quotes: q.quotes, rejected: t.rejected + q.rejected,
      quotesUnavailable: (qj as { quotesUnavailable?: boolean }).quotesUnavailable === true,
    });
  } catch (e) {
    const pe = e instanceof ProviderError ? e : new ProviderError("Unexpected provider error", "upstream", 502);
    return json({ status: "ERROR", kind: pe.kind, message: pe.message, trades: [], quotes: [] }, pe.status);
  }
}
