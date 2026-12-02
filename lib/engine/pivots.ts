import type { FootprintCandle } from "@/lib/types/market";

export type PivotKind = "high" | "low";

export interface Pivot {
  kind: PivotKind;
  index: number;
  price: number;
  time: number;
}

/** Local swing highs/lows with `left`/`right` confirmation bars. */
export function findPivots(
  candles: FootprintCandle[],
  left = 2,
  right = 2,
): Pivot[] {
  const out: Pivot[] = [];
  if (candles.length < left + right + 1) return out;
  for (let i = left; i < candles.length - right; i++) {
    const c = candles[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      const o = candles[j]!;
      if (o.high >= c.high) isHigh = false;
      if (o.low <= c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) out.push({ kind: "high", index: i, price: c.high, time: c.openTime });
    if (isLow) out.push({ kind: "low", index: i, price: c.low, time: c.openTime });
  }
  return out;
}
