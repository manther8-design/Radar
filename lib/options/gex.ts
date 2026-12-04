/**
 * Dealer gamma exposure (GEX) levels from a chain with OI and gamma.
 * Convention (dealers short customer calls & puts is NOT assumed per strike;
 * the standard retail approximation is used): calls add +GEX, puts −GEX.
 *   GEX(strike) = Σ gamma · OI · 100 · S² · 1%   (dollars per 1% move)
 * Levels: call wall (largest call GEX at/above spot), put wall (largest put
 * GEX at/below spot), gamma flip (where cumulative net GEX by strike crosses
 * zero — an approximation of the zero-gamma level). Approximate by design.
 */
export interface GexInput { strike: number; right: "call" | "put"; openInterest: number | null; gamma: number | null }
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
  let cum = 0, flip: number | null = null, prevK: number | null = null, prevCum = 0;
  for (const k of strikes) {
    const c = by.get(k)!;
    cum += c.call - c.put;
    if (prevK !== null && Math.sign(cum) !== Math.sign(prevCum) && prevCum !== 0) {
      // linear interpolation between strikes
      flip = prevK + (k - prevK) * (Math.abs(prevCum) / (Math.abs(prevCum) + Math.abs(cum)));
      if (Math.abs(flip - spot) / spot < 0.15) break;
    }
    prevK = k; prevCum = cum;
  }
  const regime = flip === null ? (netGex > 0 ? "POSITIVE" : netGex < 0 ? "NEGATIVE" : "UNKNOWN") : spot >= flip ? "POSITIVE" : "NEGATIVE";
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
