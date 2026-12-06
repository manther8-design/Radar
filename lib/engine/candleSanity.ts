/**
 * Guards against candles from another instrument leaking into a symbol's
 * history (e.g. BTC prints arriving right after switching to NVDA, then
 * cached and re-hydrated on every load). A real instrument does not trade
 * ±35% away from its own reference price inside the analysed window.
 */
export const PRICE_TOLERANCE = 0.35;

export function withinTolerance(value: number, ref: number, tol = PRICE_TOLERANCE): boolean {
  if (!(ref > 0) || !(value > 0)) return true;
  return value >= ref * (1 - tol) && value <= ref * (1 + tol);
}

export function medianClose<T extends { close: number }>(candles: readonly T[], last = 20): number | null {
  const xs = candles.slice(-last).map((c) => c.close).filter((x) => x > 0).sort((a, b) => a - b);
  if (!xs.length) return null;
  return xs[Math.floor(xs.length / 2)];
}

/** Keep only candles whose close is consistent with the reference price. */
export function candlesNearPrice<T extends { close: number }>(candles: readonly T[], ref: number | null | undefined, tol = PRICE_TOLERANCE): T[] {
  if (!ref || !(ref > 0)) return [...candles];
  return candles.filter((c) => withinTolerance(c.close, ref, tol));
}

/** True when a candle series and a price clearly belong to different instruments. */
export function mismatched<T extends { close: number }>(candles: readonly T[], price: number | null | undefined, tol = PRICE_TOLERANCE): boolean {
  const m = medianClose(candles);
  return m !== null && !!price && price > 0 && !withinTolerance(m, price, tol);
}
