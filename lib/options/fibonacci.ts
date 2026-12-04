/**
 * Fibonacci retracement of today's most recent impulse leg on the underlying
 * (session bars): high→low = down leg, low→high = up leg. Used by the entry
 * signal as a 6th confirmation (continuation entries from the 0.382–0.618
 * "golden zone"), as an invalidation (beyond 0.786 the leg is broken) and for
 * extension targets (1.272 / 1.618).
 */
export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export interface FibLeg {
  dir: "down" | "up";
  high: number;
  low: number;
  /** ratio → price (retracement measured from the leg's end back toward its start). */
  levels: Record<string, number>;
  /** Extension targets beyond the leg's end. */
  ext1272: number;
  ext1618: number;
}

export function fibLeg(bars: Array<{ t: number; h: number; l: number }>, minRangePct = 0.6): FibLeg | null {
  if (bars.length < 6) return null;
  let hi = -Infinity, lo = Infinity, hiAt = 0, loAt = 0;
  for (const b of bars) {
    if (b.h > hi) { hi = b.h; hiAt = b.t; }
    if (b.l < lo) { lo = b.l; loAt = b.t; }
  }
  const range = hi - lo;
  if (!(range > 0) || (range / lo) * 100 < minRangePct) return null;
  const dir: FibLeg["dir"] = hiAt < loAt ? "down" : "up";
  const levels: Record<string, number> = {};
  for (const r of FIB_RATIOS) levels[String(r)] = dir === "down" ? lo + range * r : hi - range * r;
  return {
    dir, high: hi, low: lo, levels,
    ext1272: dir === "down" ? hi - range * 1.272 : lo + range * 1.272,
    ext1618: dir === "down" ? hi - range * 1.618 : lo + range * 1.618,
  };
}

export interface FibRead { ok: boolean | null; label: string; note: string | null; targets: number[] }

/**
 * Read the price against the leg for a trade direction.
 *  - continuation (put on a down leg / call on an up leg): good when price sits
 *    in or just rejected the 0.382–0.618 zone; broken beyond 0.786.
 *  - counter-trend (call on a down leg / put on an up leg): good only after
 *    reclaiming 0.618; weak while still inside the first 0.382.
 */
export function readFib(leg: FibLeg | null, right: "call" | "put", price: number | null): FibRead {
  if (!leg || price === null) return { ok: null, label: "فيبوناتشي", note: null, targets: [] };
  const L = leg.levels, r = (x: number) => Math.round(x * 100) / 100;
  const continuation = (leg.dir === "down" && right === "put") || (leg.dir === "up" && right === "call");
  // retracement fraction of the leg reached by price (0 = leg end, 1 = leg start)
  const frac = leg.dir === "down" ? (price - leg.low) / (leg.high - leg.low) : (leg.high - price) / (leg.high - leg.low);
  const z382 = r(L["0.382"]), z618 = r(L["0.618"]), z786 = r(L["0.786"]);
  if (continuation) {
    const targets = [r(leg.dir === "down" ? leg.low : leg.high), r(leg.ext1272)];
    if (frac > 0.786) return { ok: false, label: "فيبوناتشي: الموجة انكسرت (فوق 0.786)", note: `السعر تجاوز 0.786 (${z786}) — الموجة ${leg.dir === "down" ? "الهابطة" : "الصاعدة"} ضعفت`, targets: [] };
    if (frac >= 0.382 && frac <= 0.618) return { ok: true, label: `فيبوناتشي: داخل المنطقة الذهبية ${z382}–${z618}`, note: `ارتداد إلى المنطقة الذهبية — دخول استمرار مع الموجة، الأهداف ${targets.join(" ثم ")}`, targets };
    if (frac < 0.382 && frac >= 0.1) return { ok: true, label: "فيبوناتشي: رفض فوق/تحت 0.382 واستئناف", note: `استئناف الموجة بعد ارتداد خفيف — الأهداف ${targets.join(" ثم ")}`, targets };
    if (frac < 0.1) return { ok: false, label: "فيبوناتشي: السعر عند نهاية الموجة", note: `السعر قرب ${leg.dir === "down" ? "القاع" : "القمة"} (${targets[0]}) — انتظر ارتداداً للمنطقة الذهبية بدل المطاردة`, targets };
    return { ok: null, label: "فيبوناتشي: بين 0.618 و0.786", note: `منطقة عميقة — الإلغاء فوق ${z786}`, targets };
  }
  // counter-trend
  if (frac >= 0.618) return { ok: true, label: `فيبوناتشي: استعاد 0.618 (${z618})`, note: `الارتداد تجاوز 0.618 — احتمال انعكاس، الهدف ${r(leg.dir === "down" ? leg.high : leg.low)}`, targets: [r(leg.dir === "down" ? leg.high : leg.low)] };
  if (frac < 0.382) return { ok: false, label: "فيبوناتشي: ارتداد ضعيف تحت 0.382", note: `عكس الموجة والسعر لم يتجاوز 0.382 (${z382}) — ضعيف`, targets: [] };
  return { ok: null, label: `فيبوناتشي: داخل ${z382}–${z618}`, note: `يحتاج إغلاقاً ${leg.dir === "down" ? "فوق" : "تحت"} ${z618} لتأكيد الانعكاس`, targets: [] };
}
