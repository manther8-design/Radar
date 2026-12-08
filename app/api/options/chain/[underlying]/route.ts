import { connection, NextRequest, NextResponse } from "next/server";
import { massiveGetAll } from "@/lib/providers/options/massiveServer";
import { normalizeMassiveChain, isValidUnderlying, MASSIVE_PROVIDER_ID } from "@/lib/providers/options/massive";
import { ProviderError } from "@/lib/providers/types";
import { guardRequest } from "@/lib/server/apiGuard";
import { activeOptionsProvider, providerTestMode } from "@/lib/providers/options/select";
import { fetchAlpacaChain } from "@/lib/providers/alpaca/optionsServer";
import { ALPACA_OPTIONS_PROVIDER_ID } from "@/lib/providers/alpaca/normalize";
import type { OptionChainRow } from "@/lib/options/types";
import { fetchThetaChain, thetaConfig } from "@/lib/providers/thetadata/server";
import { THETADATA_PROVIDER_ID } from "@/lib/providers/thetadata/normalize";

/**
 * Options chain snapshot for one underlying (server-side keys only).
 * Provider: Alpaca or Massive, chosen by OPTIONS_PROVIDER / configured keys.
 * Without a configured provider the route answers NO_LIVE_DATA — it never
 * returns placeholder contracts.
 */
function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function isoDate(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ underlying: string }> }) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 60 });
  if (!guard.ok) return json({ status: "ERROR", message: guard.error }, guard.status);
  const { underlying: raw } = await ctx.params;
  const underlying = decodeURIComponent(raw).toUpperCase().trim();
  if (!isValidUnderlying(underlying)) return json({ status: "ERROR", message: "Invalid underlying symbol" }, 400);
  const provider = activeOptionsProvider();
  if (!provider) {
    return json({ status: "NO_LIVE_DATA", provider: null, underlying, rows: [], message: "No options data provider configured. Set THETADATA_ENABLED=true (Theta Terminal running), ALPACA_API_KEY_ID + ALPACA_API_SECRET_KEY, or MASSIVE_API_KEY (server-side) — see docs/OPTIONS_PROVIDER_SETUP.md." }, 503);
  }
  const sp = req.nextUrl.searchParams;
  const clampNum = (v: string | null, lo: number, hi: number, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const dteMin = clampNum(sp.get("dteMin"), 0, 730, 3);
  const dteMax = clampNum(sp.get("dteMax"), dteMin, 730, 45);
  const pmin = clampNum(sp.get("pmin"), 0, 10_000, 0);
  const pmax = clampNum(sp.get("pmax"), pmin, 10_000, 10_000);
  const maxPages = clampNum(sp.get("maxPages"), 1, 20, 8);
  const type = sp.get("type");
  const now = Date.now();
  const q = new URLSearchParams({
    "expiration_date.gte": isoDate(now + Math.max(0, dteMin - 1) * 86_400_000),
    "expiration_date.lte": isoDate(now + (dteMax + 1) * 86_400_000),
    limit: "250",
    order: "asc",
    sort: "expiration_date",
  });
  if (type === "call" || type === "put") q.set("contract_type", type);
  const t0 = Date.now();
  // Contracts the client is following (Top board) always come back, even after
  // their price left the scan range — otherwise their price would freeze.
  const keep = new Set((sp.get("keep") ?? "").split(",").map((x) => x.trim()).filter((x) => /^O:[A-Z0-9.]{1,10}\d{6}[CP]\d{8}$/.test(x)).slice(0, 200));
  // Followed contracts can drift outside the DTE window (e.g. a held 12-09 put when the scan
  // starts at 3 DTE). Widen the fetch just enough to include them; other rows keep the window.
  const keepDtes = [...keep].map((id: string) => {
    const m = /\d{6}(?=[CP]\d{8}$)/.exec(id);
    if (!m) return null;
    const ms = Date.parse(`20${m[0].slice(0, 2)}-${m[0].slice(2, 4)}-${m[0].slice(4, 6)}T21:00:00Z`);
    return Number.isFinite(ms) ? (ms - now) / 86_400_000 : null;
  }).filter((x): x is number => x !== null && x > -1);
  const fetchDteMin = keepDtes.length ? Math.max(0, Math.min(dteMin, Math.floor(Math.min(...keepDtes)))) : dteMin;
  const fetchDteMax = keepDtes.length ? Math.min(730, Math.max(dteMax, Math.ceil(Math.max(...keepDtes)))) : dteMax;
  const widened = fetchDteMin < dteMin || fetchDteMax > dteMax;
  const rowDte = (r: OptionChainRow) => (Date.parse(`${r.contract.expiration}T21:00:00Z`) - now) / 86_400_000;
  const priceFilter = (rows: OptionChainRow[]) => rows.filter((r) => {
    if (keep.has(r.contract.id)) return true;
    if (widened) { const d = rowDte(r); if (d < dteMin - 1 || d > dteMax + 1) return false; }
    const p = r.lastTrade?.price ?? (r.quote ? (r.quote.bid + r.quote.ask) / 2 : null);
    return p === null ? false : p >= pmin * 0.5 && p <= pmax * 1.5;
  });
  if (provider === "thetadata") {
    try {
      const c = await fetchThetaChain(underlying, { dteMin: fetchDteMin, dteMax: fetchDteMax, type: type === "call" || type === "put" ? type : undefined });
      const plan = thetaConfig().plan;
      return json({
        status: c.rows.length ? "LIVE" : "EMPTY",
        provider: THETADATA_PROVIDER_ID, feed: plan, testMode: false, underlying, fetchedAt: Date.now(), latencyMs: Date.now() - t0,
        mode: "live", hasQuotes: c.hasQuotes, hasTrades: false, hasGreeks: c.hasGreeks, greeksSource: "calc",
        rows: priceFilter(c.rows), total: c.rows.length, rejected: c.rejected, truncated: false,
        message: [plan === "value" ? "ThetaData Value: real-time snapshots (volume deltas), no trade-level prints" : null, c.oiAvailable ? null : "Open interest unavailable", c.partial === "ohlc" ? "Volume (OHLC) unavailable right now" : c.partial === "quotes" ? "Quotes unavailable right now" : null].filter(Boolean).join(" · ") || undefined,
      });
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError("Unexpected provider error", "upstream", 502);
      return json({ status: pe.kind === "not-configured" ? "NO_LIVE_DATA" : "ERROR", provider: THETADATA_PROVIDER_ID, underlying, kind: pe.kind, message: pe.message, rows: [] }, pe.status);
    }
  }
  if (provider === "alpaca") {
    try {
      const c = await fetchAlpacaChain(underlying, { dteMin: fetchDteMin, dteMax: fetchDteMax, type: type === "call" || type === "put" ? type : undefined, maxPages });
      const testMode = providerTestMode(provider);
      return json({
        status: c.mode === "delayed" ? "DELAYED" : c.rows.length ? "LIVE" : "EMPTY",
        provider: ALPACA_OPTIONS_PROVIDER_ID, feed: c.feed, testMode, underlying, fetchedAt: Date.now(), latencyMs: Date.now() - t0,
        mode: c.mode, hasQuotes: c.hasQuotes, hasTrades: c.hasTrades, hasGreeks: c.hasGreeks,
        rows: priceFilter(c.rows), total: c.rows.length, rejected: c.rejected, truncated: c.truncated,
        message: [testMode ? "INDICATIVE feed (free): quotes are derived, trades delayed 15 min — TEST mode" : null, c.contractsAvailable ? null : "Open interest unavailable (contracts endpoint failed)", c.truncated ? "Chain truncated; narrow the DTE range" : null].filter(Boolean).join(" · ") || undefined,
      });
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError("Unexpected provider error", "upstream", 502);
      return json({ status: pe.kind === "not-configured" ? "NO_LIVE_DATA" : "ERROR", provider: ALPACA_OPTIONS_PROVIDER_ID, underlying, kind: pe.kind, message: pe.message, rows: [] }, pe.status);
    }
  }
  try {
    const { results, truncated } = await massiveGetAll(`/v3/snapshot/options/${encodeURIComponent(underlying)}?${q}`, maxPages);
    const norm = normalizeMassiveChain({ results }, Date.now());
    // Server-side premium pre-filter (widened) keeps payloads small; scoring filters happen client-side.
    const rows = priceFilter(norm.rows);
    return json({
      status: norm.mode === "delayed" ? "DELAYED" : norm.rows.length ? "LIVE" : "EMPTY",
      provider: MASSIVE_PROVIDER_ID, testMode: false, underlying, fetchedAt: Date.now(), latencyMs: Date.now() - t0,
      mode: norm.mode, hasQuotes: norm.hasQuotes, hasTrades: norm.hasTrades, hasGreeks: norm.hasGreeks,
      rows, total: norm.rows.length, rejected: norm.rejected, truncated,
      message: truncated ? `Chain truncated at ${maxPages} pages; narrow the DTE range.` : undefined,
    });
  } catch (e) {
    const pe = e instanceof ProviderError ? e : new ProviderError("Unexpected provider error", "upstream", 502);
    return json({ status: pe.kind === "not-configured" ? "NO_LIVE_DATA" : "ERROR", provider: MASSIVE_PROVIDER_ID, underlying, kind: pe.kind, message: pe.message, rows: [] }, pe.status);
  }
}
