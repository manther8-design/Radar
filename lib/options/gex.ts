/**
 * Dealer gamma exposure (GEX) levels from a chain with OI and gamma.
 * Convention (dealers short customer calls & puts is NOT assumed per strike;
 * the standard retail approximation is used): calls add +GEX, puts −GEX.
 *   GEX(strike) = Σ gamma · OI · 100 · S² · 1%   (dollars per 1% move)
 * Levels: call wall (largest call GEX at/above spot), put wall (largest put
 * GEX at/below spot), gamma flip (where cumulative net GEX by strike crosses
 * zero — an approximation of the zero-gamma level). Approximate by design.
 */
export interface GexInput {
  strike: number; right: "call" | "put"; openInterest: number | null; gamma: number | null;
  /** Implied volatility (decimal) and time to expiry in years — enable the true zero-gamma profile. */
  iv?: number | null; t?: number | null;
}

const RATE = 0.04;
/** Black-Scholes gamma (same for calls and puts). */
export function bsGamma(S: number, K: number, T: number, sigma: number, r = RATE): number {
  if (!(S > 0 && K > 0 && T > 0 && sigma > 0)) return 0;
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + (sigma * sigma) / 2) * T) / sq;
  return Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI) / (S * sq);
}

/** Search window around spot for the zero-gamma level. Beyond it the level is meaningless for trading. */
export const FLIP_RANGE = 0.15;

/**
 * Zero gamma (gamma flip) the standard way: re-price every contract's gamma at
 * hypothetical spot prices and find where total dealer GEX changes sign. Returns
 * the crossing nearest to spot within ±FLIP_RANGE, or null if GEX keeps one sign.
 */
export function zeroGammaProfile(spot: number, rows: GexInput[]): { flip: number | null; netAtSpot: number } | null {
  const usable = rows.filter((r) => (r.openInterest ?? 0) > 0 && (r.iv ?? 0) > 0.01 && (r.iv ?? 0) < 5 && (r.t ?? 0) > 0);
  if (usable.length < 8) return null;
  const net = (S: number) => usable.reduce((s, r) => s + (r.right === "call" ? 1 : -1) * bsGamma(S, r.strike, Math.max(r.t!, 1 / (365 * 24)), r.iv!) * r.openInterest! * 100 * S * S * 0.01, 0);
  const steps = 120;
  const lo = spot * (1 - FLIP_RANGE), hi = spot * (1 + FLIP_RANGE);
  let best: number | null = null;
  let prevS = lo, prevV = net(lo);
  for (let i = 1; i <= steps; i++) {
    const S = lo + ((hi - lo) * i) / steps;
    const v = net(S);
    if (prevV !== 0 && Math.sign(v) !== Math.sign(prevV)) {
      const x = prevS + (S - prevS) * (Math.abs(prevV) / (Math.abs(prevV) + Math.abs(v)));
      if (best === null || Math.abs(x - spot) < Math.abs(best - spot)) best = x;
    }
    prevS = S; prevV = v;
  }
  return { flip: best, netAtSpot: net(spot) };
}
export interface GexLevels {
  underlying: string;
  spot: number;
  netGex: number;
  callWall: number | null;
  putWall: number | null;
  flip: number | null;
  /** Spot above the flip → positive gamma (moves dampened); below → negative (moves amplified). */
  regime: "POSITIVE" | "NEGATIVE" | "UNKNOWN";
  strikes: number;
  at: number;
}

export function computeGex(underlying: string, spot: number, rows: GexInput[], at: number): GexLevels | null {
  if (!(spot > 0)) return null;
  const by = new Map<number, { call: number; put: number }>();
  for (const r of rows) {
    if (!r.openInterest || r.openInterest <= 0 || r.gamma === null || !Number.isFinite(r.gamma)) continue;
    const g = r.gamma * r.openInterest * 100 * spot * spot * 0.01;
    const c = by.get(r.strike) ?? { call: 0, put: 0 };
    if (r.right === "call") c.call += g; else c.put += g;
    by.set(r.strike, c);
  }
  if (by.size < 4) return null;
  const strikes = [...by.keys()].sort((a, b) => a - b);
  let netGex = 0, callWall: number | null = null, putWall: number | null = null, cw = -1, pw = -1;
  for (const k of strikes) {
    const c = by.get(k)!;
    netGex += c.call - c.put;
    if (k >= spot && c.call > cw) { cw = c.call; callWall = k; }
    if (k <= spot && c.put > pw) { pw = c.put; putWall = k; }
  }
  // Preferred: true zero-gamma profile (needs IV + expiry per contract).
  const profile = zeroGammaProfile(spot, rows);
  let flip: number | null = null;
  let regime: GexLevels["regime"];
  if (profile) {
    flip = profile.flip;
    regime = profile.netAtSpot > 0 ? "POSITIVE" : profile.netAtSpot < 0 ? "NEGATIVE" : "UNKNOWN";
  } else {
    // Fallback: cumulative net GEX by strike; only a crossing near spot counts
    // (a far-away crossing — e.g. 69 for NVDA at 133 — is noise from deep OTM strikes).
    let cum = 0, prevK: number | null = null, prevCum = 0;
    for (const k of strikes) {
      const c = by.get(k)!;
      cum += c.call - c.put;
      if (prevK !== null && prevCum !== 0 && Math.sign(cum) !== Math.sign(prevCum)) {
        const x = prevK + (k - prevK) * (Math.abs(prevCum) / (Math.abs(prevCum) + Math.abs(cum)));
        if (Math.abs(x - spot) / spot <= FLIP_RANGE && (flip === null || Math.abs(x - spot) < Math.abs(flip - spot))) flip = x;
      }
      prevK = k; prevCum = cum;
    }
    regime = flip === null ? (netGex > 0 ? "POSITIVE" : netGex < 0 ? "NEGATIVE" : "UNKNOWN") : spot >= flip ? "POSITIVE" : "NEGATIVE";
  }
  return { underlying, spot, netGex, callWall, putWall, flip: flip !== null ? Math.round(flip * 100) / 100 : null, regime, strikes: by.size, at };
}

/** Plain-language notes for an entry on this underlying. */
export function gexNotes(g: GexLevels, right: "call" | "put", price: number): string[] {
  const out: string[] = [];
  if (g.regime === "NEGATIVE") out.push(`جاما سلبية (تحت ${g.flip ?? "نقطة الانقلاب"}) — الحركات تتضخم`);
  else if (g.regime === "POSITIVE") out.push(`جاما إيجابية (فوق ${g.flip ?? "نقطة الانقلاب"}) — الحركات تُكبح`);
  if (right === "call" && g.callWall !== null && g.callWall > price) out.push(`جدار الكول ${g.callWall} (${(((g.callWall - price) / price) * 100).toFixed(1)}%) — هدف/مقاومة محتملة`);
  if (right === "put" && g.putWall !== null && g.putWall < price) out.push(`جدار البوت ${g.putWall} (${(((price - g.putWall) / price) * 100).toFixed(1)}%) — هدف/دعم محتمل`);
  return out;
}

/** Where price sits versus zero gamma: below = negative gamma (moves amplify), above = positive (moves dampen). */
export type GammaZone = "neg" | "pos" | "na";

export function gammaZone(g: GexLevels | null | undefined, price: number | null | undefined): GammaZone {
  if (!g || !price || !(price > 0)) return "na";
  if (g.flip !== null) return price < g.flip ? "neg" : "pos";
  return g.regime === "NEGATIVE" ? "neg" : g.regime === "POSITIVE" ? "pos" : "na";
}

/** Distance to a wall (fraction of price) under which the move in that direction is considered capped. */
export const WALL_NEAR = 0.006;

/**
 * Conviction adjustment from dealer gamma, bounded small (the learner measures whether it helps):
 *  - Negative gamma: downside momentum is amplified → puts +6, calls −4.
 *  - Positive gamma: moves are dampened → an idea pressing right into its wall (≤0.6%) −8.
 */
export function gexAdjust(g: GexLevels | null | undefined, right: "call" | "put", price: number | null | undefined): { adjust: number; note: string | null } {
  if (!g || !price || !(price > 0)) return { adjust: 0, note: null };
  const zone = gammaZone(g, price);
  // Negative gamma amplifies moves in BOTH directions. The old fixed "puts +6 / calls −4"
  // tilted the hunter to puts (32 of 33 paper trades); direction is now left to the tape,
  // the day type and what the learner measures for "right × gamma".
  if (zone === "neg") return { adjust: 0, note: null };
  if (zone === "pos") {
    if (right === "call" && g.callWall !== null && g.callWall > price && (g.callWall - price) / price <= WALL_NEAR)
      return { adjust: -8, note: `ملاصق لجدار الكول ${g.callWall} في جاما إيجابية — مساحة الصعود محدودة` };
    if (right === "put" && g.putWall !== null && g.putWall < price && (price - g.putWall) / price <= WALL_NEAR)
      return { adjust: -8, note: `ملاصق لجدار البوت ${g.putWall} في جاما إيجابية — مساحة الهبوط محدودة` };
  }
  return { adjust: 0, note: null };
}

/** Hysteresis band around the flip for crossing alerts (avoid flapping on noise). */
export const FLIP_HYSTERESIS = 0.001;
