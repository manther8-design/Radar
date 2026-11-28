// ============================================================
// SECTION #15 — MULTI-TIMEFRAME INTELLIGENCE (8 TIMEFRAMES)
// 1m, 5m, 15m, 30m, 1h, 4h, 1d, 1w
// Computes directional confluence (e.g. "6/8 Timeframes Bullish")
// and flags Lower-TF vs Higher-TF conflicts explicitly.
// ============================================================

import type { SeedBar } from "@/lib/engine/historySeed";

export type MtfKey = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d" | "1w";
export type MtfBias = "BULLISH" | "BEARISH" | "NEUTRAL";

export interface MtfFrameResult {
  tf: MtfKey;
  roleAr: string;
  bias: MtfBias;
  strength: number; // 0..100
  rvol: number;
  structure: "UP" | "DOWN" | "RANGE";
  barsUsed: number;
}

export interface MtfConfluenceReport {
  symbol: string;
  frames: MtfFrameResult[];
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  totalFrames: number;
  dominantBias: MtfBias;
  headlineAr: string;
  headlineEn: string;
  conflictWarningAr: string | null;
  conflictWarningEn: string | null;
  alignmentScore: number; // 0..100
}

const TF_ROLES_AR: Record<MtfKey, string> = {
  "1m": "التنفيذ والضغط اللحظي",
  "5m": "اكتشاف الدخول المبكر",
  "15m": "تأكيد الاتجاه اللحظي",
  "30m": "بناء الهيكل",
  "1h": "اتجاه الحركة",
  "4h": "الاتجاه الرئيسي",
  "1d": "الدعم والمقاومة اليومية",
  "1w": "الموقع ضمن الاتجاه العام",
};

/** Aggregate base bars into larger timeframe buckets (e.g. 5m -> 15m/30m, 1h -> 4h, 1d -> 1w). */
export function aggregateBars(bars: SeedBar[], bucketMs: number): SeedBar[] {
  if (!bars.length) return [];
  const out: SeedBar[] = [];
  let cur: SeedBar | null = null;
  let curKey = -1;
  for (const b of bars) {
    const key = Math.floor(b.time / bucketMs);
    if (!cur || key !== curKey) {
      if (cur) out.push(cur);
      cur = { ...b, time: key * bucketMs };
      curKey = key;
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function ema(vals: number[], n: number): number {
  if (vals.length === 0) return 0;
  const k = 2 / (n + 1);
  let e = vals[0]!;
  for (let i = 1; i < vals.length; i++) e = vals[i]! * k + e * (1 - k);
  return e;
}

export function evaluateSingleTimeframe(tf: MtfKey, bars: SeedBar[]): MtfFrameResult {
  if (bars.length < 8) {
    return {
      tf,
      roleAr: TF_ROLES_AR[tf],
      bias: "NEUTRAL",
      strength: 50,
      rvol: 1,
      structure: "RANGE",
      barsUsed: bars.length,
    };
  }
  const closes = bars.map((b) => b.close);
  const spot = closes[closes.length - 1]!;
  const e9 = ema(closes.slice(-30), 9);
  const e21 = ema(closes.slice(-60), 21);
  const avgVol = bars.slice(-20).reduce((s, b) => s + b.volume, 0) / Math.min(20, bars.length) || 1;
  const rvol = Number((bars[bars.length - 1]!.volume / avgVol).toFixed(2));

  // Structure HH/HL vs LH/LL across two halves of recent 12 bars
  const seg = bars.slice(-Math.min(12, bars.length));
  const mid = Math.floor(seg.length / 2);
  const firstHi = Math.max(...seg.slice(0, mid).map((b) => b.high));
  const secondHi = Math.max(...seg.slice(mid).map((b) => b.high));
  const firstLo = Math.min(...seg.slice(0, mid).map((b) => b.low));
  const secondLo = Math.min(...seg.slice(mid).map((b) => b.low));
  const structure: MtfFrameResult["structure"] =
    secondHi > firstHi && secondLo > firstLo
      ? "UP"
      : secondHi < firstHi && secondLo < firstLo
        ? "DOWN"
        : "RANGE";

  let score = 50;
  if (spot > e9) score += 14;
  else if (spot < e9) score -= 14;
  if (e9 > e21) score += 16;
  else if (e9 < e21) score -= 16;
  if (structure === "UP") score += 14;
  else if (structure === "DOWN") score -= 14;
  if (rvol >= 1.3) score += spot >= bars[bars.length - 1]!.open ? 6 : -6;

  score = Math.max(0, Math.min(100, Math.round(score)));
  const bias: MtfBias = score >= 60 ? "BULLISH" : score <= 40 ? "BEARISH" : "NEUTRAL";
  return {
    tf,
    roleAr: TF_ROLES_AR[tf],
    bias,
    strength: score,
    rvol,
    structure,
    barsUsed: bars.length,
  };
}

export function evaluateMtfConfluence(
  symbol: string,
  seriesByTf: Partial<Record<MtfKey, SeedBar[]>>,
): MtfConfluenceReport {
  const order: MtfKey[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];
  const frames = order.map((tf) => evaluateSingleTimeframe(tf, seriesByTf[tf] ?? []));

  const bullishCount = frames.filter((f) => f.bias === "BULLISH").length;
  const bearishCount = frames.filter((f) => f.bias === "BEARISH").length;
  const neutralCount = frames.length - bullishCount - bearishCount;
  const dominantBias: MtfBias =
    bullishCount > bearishCount && bullishCount >= 4
      ? "BULLISH"
      : bearishCount > bullishCount && bearishCount >= 4
        ? "BEARISH"
        : "NEUTRAL";

  const ltf = frames.slice(0, 3); // 1m, 5m, 15m
  const htf = frames.slice(4, 8); // 1h, 4h, 1d, 1w
  const ltfBull = ltf.filter((f) => f.bias === "BULLISH").length >= 2;
  const ltfBear = ltf.filter((f) => f.bias === "BEARISH").length >= 2;
  const htfBull = htf.filter((f) => f.bias === "BULLISH").length >= 2;
  const htfBear = htf.filter((f) => f.bias === "BEARISH").length >= 2;

  let conflictWarningAr: string | null = null;
  let conflictWarningEn: string | null = null;
  if (ltfBull && htfBear) {
    conflictWarningAr = "⚠️ الأطر الصغيرة صاعدة لكن الأطر الكبيرة هابطة (تعاكس اتجاه)";
    conflictWarningEn = "⚠️ Lower Timeframes Bullish — Higher Timeframes Bearish";
  } else if (ltfBear && htfBull) {
    conflictWarningAr = "⚠️ الأطر الصغيرة هابطة لكن الأطر الكبيرة صاعدة (تصحيح ضمن اتجاه صاعد)";
    conflictWarningEn = "⚠️ Lower Timeframes Bearish — Higher Timeframes Bullish";
  }

  const maxSide = Math.max(bullishCount, bearishCount);
  const alignmentScore = Math.round((maxSide / frames.length) * 100);
  const headlineAr =
    dominantBias === "BULLISH"
      ? `${bullishCount}/${frames.length} أطر زمنية صاعدة`
      : dominantBias === "BEARISH"
        ? `${bearishCount}/${frames.length} أطر زمنية هابطة`
        : `تذبذب مختلط (${bullishCount} صاعد · ${bearishCount} هابط)`;
  const headlineEn =
    dominantBias === "BULLISH"
      ? `${bullishCount}/${frames.length} Timeframes Bullish`
      : dominantBias === "BEARISH"
        ? `${bearishCount}/${frames.length} Timeframes Bearish`
        : `Mixed (${bullishCount} Bullish / ${bearishCount} Bearish)`;

  return {
    symbol,
    frames,
    bullishCount,
    bearishCount,
    neutralCount,
    totalFrames: frames.length,
    dominantBias,
    headlineAr,
    headlineEn,
    conflictWarningAr,
    conflictWarningEn,
    alignmentScore,
  };
}
