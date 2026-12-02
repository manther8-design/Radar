// ============================================================
// PIVOT SUPPORT / RESISTANCE — trend tilt from classic PP
//   PP = (H + L + C) / 3
//   R  = PP + k (H − L)     k ∈ {0.386, 0.500, 0.618}
//   S  = PP − k (H − L)
//
// Score grows from PP toward resistance (صعود) or support (هبوط).
// Dwell in the same side of PP strengthens the lean (قبول سعري).
// ============================================================

import type { FootprintCandle } from "@/lib/types/market";

export const PIVOT_K = [0.386, 0.5, 0.618] as const;
export type PivotK = (typeof PIVOT_K)[number];

export interface PivotBand {
  k: PivotK;
  level: number;
  label: string;
}

/** Auction zone relative to pivot structure. */
export type PivotZone =
  | "at_pp"
  | "above_pp"
  | "below_pp"
  | "r0386"
  | "r0500"
  | "r0618"
  | "s0386"
  | "s0500"
  | "s0618";

export type PivotLean = "bullish" | "bearish" | "neutral";

export interface PivotLevelsState {
  pp: number;
  high: number;
  low: number;
  close: number;
  range: number;
  resistances: PivotBand[];
  supports: PivotBand[];
  /** Directional lean for engines (buy/sell/wait). */
  bias: "buy" | "sell" | "wait";
  /** 0–100: distance from PP toward R (up) or S (down), plus dwell. */
  biasScore: number;
  /** Human lean label: يميل للصعود / يميل للهبوط / محايد. */
  lean: PivotLean;
  leanLabel: string;
  zone: PivotZone;
  /** Consecutive closes on the same side of PP (acceptance). */
  dwellBars: number;
  /** Progress in fib-k units from PP (|px−PP|/range). */
  progressK: number;
  nearestSupport: number | null;
  nearestResistance: number | null;
  summary: string;
  source: string;
}

export const IDLE_PIVOT_LEVELS: PivotLevelsState = {
  pp: 0,
  high: 0,
  low: 0,
  close: 0,
  range: 0,
  resistances: [],
  supports: [],
  bias: "wait",
  biasScore: 0,
  lean: "neutral",
  leanLabel: "محايد عند المحور",
  zone: "at_pp",
  dwellBars: 0,
  progressK: 0,
  nearestSupport: null,
  nearestResistance: null,
  summary: "بانتظار شمعة مكتملة لحساب المحور",
  source: "",
};

/**
 * Map distance-from-PP in units of (H−L) to 0–95.
 * 0 at PP → ~45 at 0.386 → ~62 at 0.500 → ~78 at 0.618 → 95 at full range.
 */
export function scoreFromPivotProgress(progressK: number): number {
  const k = Math.max(0, progressK);
  if (k <= 0) return 0;
  if (k >= 1) return 95;
  if (k >= 0.618) return Math.round(78 + ((k - 0.618) / (1 - 0.618)) * 17);
  if (k >= 0.5) return Math.round(62 + ((k - 0.5) / (0.618 - 0.5)) * 16);
  if (k >= 0.386) return Math.round(45 + ((k - 0.386) / (0.5 - 0.386)) * 17);
  return Math.round((k / 0.386) * 45);
}

function zoneOf(px: number, pp: number, resistances: PivotBand[], supports: PivotBand[]): PivotZone {
  const eps = Math.max(Math.abs(pp) * 1e-5, 1e-8);
  if (Math.abs(px - pp) <= eps) return "at_pp";
  if (px > pp) {
    if (px >= resistances[2]!.level) return "r0618";
    if (px >= resistances[1]!.level) return "r0500";
    if (px >= resistances[0]!.level) return "r0386";
    return "above_pp";
  }
  if (px <= supports[2]!.level) return "s0618";
  if (px <= supports[1]!.level) return "s0500";
  if (px <= supports[0]!.level) return "s0386";
  return "below_pp";
}

/** Consecutive closes strictly above / below PP (acceptance of the auction side). */
export function countDwellBars(
  candles: FootprintCandle[],
  pp: number,
  side: "buy" | "sell" | "wait",
): number {
  if (side === "wait" || !candles.length) return 0;
  let n = 0;
  for (let i = candles.length - 1; i >= 0; i--) {
    const c = candles[i]!.close;
    const ok = side === "buy" ? c > pp : c < pp;
    if (!ok) break;
    n++;
  }
  return n;
}

/** Recent failed break: pierced first band then closed back through PP. */
function failedAuction(
  candles: FootprintCandle[],
  pp: number,
  r0386: number,
  s0386: number,
): "bull_fail" | "bear_fail" | null {
  const slice = candles.slice(-12);
  if (slice.length < 4) return null;
  let sawAboveR = false;
  let sawBelowS = false;
  for (const c of slice) {
    if (c.high >= r0386) sawAboveR = true;
    if (c.low <= s0386) sawBelowS = true;
  }
  const last = slice[slice.length - 1]!.close;
  if (sawAboveR && last < pp) return "bull_fail";
  if (sawBelowS && last > pp) return "bear_fail";
  return null;
}

function leanLabelOf(
  lean: PivotLean,
  biasScore: number,
  zone: PivotZone,
  dwellBars: number,
): string {
  if (lean === "neutral") return "محايد عند المحور";
  const strong = biasScore >= 70;
  const mid = biasScore >= 45;
  if (lean === "bullish") {
    if (strong || zone === "r0618" || zone === "r0500") return "صعود قوي فوق المقاومات";
    if (mid || zone === "r0386") return "يميل للصعود (فوق R0.386)";
    if (dwellBars >= 5) return "يميل للصعود — قبول فوق PP";
    return "يميل للصعود";
  }
  if (strong || zone === "s0618" || zone === "s0500") return "هبوط قوي تحت الدعوم";
  if (mid || zone === "s0386") return "يميل للهبوط (تحت S0.386)";
  if (dwellBars >= 5) return "يميل للهبوط — قبول تحت PP";
  return "يميل للهبوط";
}

/**
 * Classic floor-trader + fib-band narrative (Arabic).
 * Rules: PP as balance; acceptance = multi-bar hold; fib bands = measured targets.
 */
export function writePivotNarrative(input: {
  lean: PivotLean;
  biasScore: number;
  zone: PivotZone;
  dwellBars: number;
  progressK: number;
  nearestSupportLabel?: string;
  nearestResistanceLabel?: string;
  failed?: "bull_fail" | "bear_fail" | null;
}): string {
  const { lean, biasScore, zone, dwellBars, progressK, failed } = input;
  const kPct = (progressK * 100).toFixed(0);

  if (failed === "bull_fail") {
    return `كسر وهمي للمقاومة ثم إغلاق تحت PP — فشل مزاد صاعد؛ يميل للهبوط (${biasScore}%)`;
  }
  if (failed === "bear_fail") {
    return `كسر وهمي للدعم ثم إغلاق فوق PP — فشل مزاد هابط؛ يميل للصعود (${biasScore}%)`;
  }

  if (lean === "neutral") {
    return "السعر عند نقطة المحور PP — توازن بين المشترين والبائعين؛ انتظر قبول فوق/تحت المحور";
  }

  const dwell =
    dwellBars >= 8
      ? `استقرار ${dwellBars} شمعة على نفس الجهة (قبول سعري قوي)`
      : dwellBars >= 3
        ? `استمرار ${dwellBars} شموع على نفس الجهة`
        : `انتقال حديث من المحور`;

  if (lean === "bullish") {
    const target = input.nearestResistanceLabel ?? "R0.386";
    if (zone === "r0618" || zone === "r0500") {
      return `صعود ممتد إلى ${zone.toUpperCase()} — تقدّم ${kPct}% من المدى نحو المقاومة؛ ${dwell}`;
    }
    if (zone === "r0386") {
      return `يميل للصعود: تخطّى R0.386 — الهدف التالي ${target}؛ القوة ${biasScore}% · ${dwell}`;
    }
    return `يميل للصعود من PP باتجاه المقاومة (${kPct}% من المدى) — أقرب هدف ${target}؛ ${dwell}`;
  }

  const target = input.nearestSupportLabel ?? "S0.386";
  if (zone === "s0618" || zone === "s0500") {
    return `هبوط ممتد إلى ${zone.toUpperCase()} — تقدّم ${kPct}% من المدى نحو الدعم؛ ${dwell}`;
  }
  if (zone === "s0386") {
    return `يميل للهبوط: كسر S0.386 — الهدف التالي ${target}؛ القوة ${biasScore}% · ${dwell}`;
  }
  return `يميل للهبوط من PP باتجاه الدعم (${kPct}% من المدى) — أقرب هدف ${target}؛ ${dwell}`;
}

function dwellBoost(dwellBars: number): number {
  if (dwellBars < 3) return 0;
  if (dwellBars < 5) return 4;
  if (dwellBars < 8) return 8;
  if (dwellBars < 13) return 12;
  return 16;
}

/** Classic pivot + fib-style k bands; score grows from PP toward R or S. */
export function calcPivotLevels(
  high: number,
  low: number,
  close: number,
  price?: number | null,
  source = "HLC",
  opts?: { candles?: FootprintCandle[] },
): PivotLevelsState {
  if (![high, low, close].every(Number.isFinite) || high < low || high <= 0) {
    return { ...IDLE_PIVOT_LEVELS, source };
  }
  const pp = (high + low + close) / 3;
  const range = Math.max(high - low, Math.abs(pp) * 1e-6);
  const resistances: PivotBand[] = PIVOT_K.map((k) => ({
    k,
    level: pp + k * range,
    label: `R${String(k).replace(/0+$/, "").replace(/\.$/, "")}`,
  }));
  const supports: PivotBand[] = PIVOT_K.map((k) => ({
    k,
    level: pp - k * range,
    label: `S${String(k).replace(/0+$/, "").replace(/\.$/, "")}`,
  }));

  const px = price ?? close;
  const zone = zoneOf(px, pp, resistances, supports);
  const signed = px - pp;
  const progressK = Math.abs(signed) / range;

  let bias: PivotLevelsState["bias"] = "wait";
  let lean: PivotLean = "neutral";
  if (signed > 0) {
    bias = "buy";
    lean = "bullish";
  } else if (signed < 0) {
    bias = "sell";
    lean = "bearish";
  }

  const candles = opts?.candles ?? [];
  const dwellBars = countDwellBars(candles, pp, bias);
  const failed = failedAuction(candles, pp, resistances[0]!.level, supports[0]!.level);

  // Failed auction flips lean when close reclaimed the other side of PP
  if (failed === "bull_fail") {
    bias = "sell";
    lean = "bearish";
  } else if (failed === "bear_fail") {
    bias = "buy";
    lean = "bullish";
  }

  const base = scoreFromPivotProgress(progressK);
  const boost = lean === "neutral" ? 0 : dwellBoost(dwellBars);
  const failBoost = failed ? 8 : 0;
  const biasScore =
    lean === "neutral" ? 0 : Math.max(0, Math.min(100, base + boost + failBoost));

  const above = supports.filter((s) => s.level <= px).sort((a, b) => b.level - a.level);
  const below = resistances.filter((r) => r.level >= px).sort((a, b) => a.level - b.level);
  const nearestSupport = above[0] ?? supports[0]!;
  const nearestResistance = below[0] ?? resistances[0]!;

  const label = leanLabelOf(lean, biasScore, zone, dwellBars);
  const summary = writePivotNarrative({
    lean,
    biasScore,
    zone,
    dwellBars,
    progressK,
    nearestSupportLabel: nearestSupport.label,
    nearestResistanceLabel: nearestResistance.label,
    failed,
  });

  return {
    pp,
    high,
    low,
    close,
    range,
    resistances,
    supports,
    bias,
    biasScore,
    lean,
    leanLabel: label,
    zone,
    dwellBars,
    progressK,
    nearestSupport: nearestSupport.level,
    nearestResistance: nearestResistance.level,
    summary,
    source,
  };
}

/**
 * Prefer previous UTC day's H/L/C when enough history exists;
 * else use the prior N completed bars as the pivot window.
 */
export function calcPivotFromCandles(
  candles: FootprintCandle[],
  opts?: { price?: number | null; lookback?: number },
): PivotLevelsState {
  const complete = candles.filter((c) => c.complete !== false && Number.isFinite(c.close));
  if (complete.length < 3) return { ...IDLE_PIVOT_LEVELS };

  const price = opts?.price ?? complete.at(-1)!.close;
  const lookback = opts?.lookback ?? 48;

  const last = complete[complete.length - 1]!;
  const today = Math.floor(last.openTime / 86_400_000) * 86_400_000;
  const priorDay = complete.filter((c) => c.openTime >= today - 86_400_000 && c.openTime < today);
  if (priorDay.length >= 3) {
    const high = Math.max(...priorDay.map((c) => c.high));
    const low = Math.min(...priorDay.map((c) => c.low));
    const close = priorDay[priorDay.length - 1]!.close;
    return calcPivotLevels(high, low, close, price, "يوم سابق UTC", { candles: complete });
  }

  const window = complete.slice(-lookback - 1, -1);
  const use = window.length >= 3 ? window : complete.slice(0, -1);
  if (use.length < 2) return { ...IDLE_PIVOT_LEVELS };
  const high = Math.max(...use.map((c) => c.high));
  const low = Math.min(...use.map((c) => c.low));
  const close = use[use.length - 1]!.close;
  return calcPivotLevels(high, low, close, price, `${use.length} شمعة سابقة`, { candles: complete });
}
