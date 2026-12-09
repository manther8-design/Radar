import { connection, NextRequest, NextResponse } from "next/server";
import { guardRequest } from "@/lib/server/apiGuard";
import { isValidUnderlying } from "@/lib/providers/options/massive";
import { activeOptionsProvider } from "@/lib/providers/options/select";
import { fetchThetaChain } from "@/lib/providers/thetadata/server";
import { ProviderError } from "@/lib/providers/types";
import { computeGex, type GexLevels } from "@/lib/options/gex";

/**
 * Approximate dealer-gamma levels (call wall, put wall, gamma flip) for one
 * underlying, from the full chain (0–45 DTE) with OI and locally computed
 * gamma. ThetaData only (needs every strike + OI). Cached 10 minutes.
 */
const cache = new Map<string, { at: number; body: GexLevels }>();
const TTL = 10 * 60_000;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ underlying: string }> }) {
  await connection();
  const guard = guardRequest(req.headers, { perMinute: 20 });
  if (!guard.ok) return json({ status: "ERROR", message: guard.error }, guard.status);
  const underlying = decodeURIComponent((await ctx.params).underlying).toUpperCase().trim();
  if (!isValidUnderlying(underlying)) return json({ status: "ERROR", message: "Invalid underlying symbol" }, 400);
  if (activeOptionsProvider() !== "thetadata") return json({ status: "UNSUPPORTED", message: "GEX needs ThetaData (all strikes + OI)" }, 501);
  const c = cache.get(underlying);
  if (c && Date.now() - c.at < TTL) return json({ status: "OK", gex: c.body, cached: true });
  try {
    const chain = await fetchThetaChain(underlying, { dteMin: 0, dteMax: 45 });
    const spot = chain.rows.find((r) => r.underlyingPrice)?.underlyingPrice ?? null;
    if (!spot) return json({ status: "NO_DATA", message: "Underlying price unavailable (needs Alpaca keys)" }, 503);
    const now = Date.now();
    const gex = computeGex(underlying, spot, chain.rows.map((r) => ({
      strike: r.contract.strike, right: r.contract.right, openInterest: r.openInterest, gamma: r.greeks.gamma,
      iv: r.impliedVolatility,
      t: Math.max(0, (Date.parse(`${r.contract.expiration}T21:00:00Z`) - now) / (365 * 86_400_000)),
    })), now);
    if (!gex) return json({ status: "NO_DATA", message: "Not enough strikes with OI and gamma" }, 503);
    cache.set(underlying, { at: Date.now(), body: gex });
    return json({ status: "OK", gex });
  } catch (e) {
    const pe = e instanceof ProviderError ? e : new ProviderError("Unexpected provider error", "upstream", 502);
    return json({ status: "ERROR", message: pe.message }, pe.status);
  }
}
