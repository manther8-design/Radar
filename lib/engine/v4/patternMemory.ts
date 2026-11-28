// ============================================================
// SECTION #26 — PATTERN MEMORY ENGINE
// Compares the current multi-factor bar fingerprint against past
// historical windows (zero look-ahead) and reports historical
// forward outcomes strictly as statistical context (never a guarantee).
// ============================================================

import type { SeedBar } from "@/lib/engine/historySeed";

export interface HistoricalAnalogue {
  matchTime: number;
  similarityPct: number;
  forward3dPct: number;
  forward5dPct: number;
  forward10dPct: number;
  mfe5dPct: number;
  mae5dPct: number;
}

export interface PatternMemoryReport {
  symbol: string;
  available: boolean;
  matchesFound: number;
  positive5dCount: number;
  positive5dRatePct: number;
  avgForward3dPct: number;
  avgForward5dPct: number;
  avgForward10dPct: number;
  avgMfe5dPct: number;
  avgMae5dPct: number;
  summaryAr: string;
  disclaimerAr: string;
  topMatches: HistoricalAnalogue[];
}

function fingerprint(bars: SeedBar[], idx: number): number[] | null {
  if (idx < 20) return null;
  const cur = bars[idx]!;
  const spot = Math.max(cur.close, 1e-6);
  const ret5 = ((spot / Math.max(bars[idx - 5]!.close, 1e-6)) - 1) * 100;
  const ret10 = ((spot / Math.max(bars[idx - 10]!.close, 1e-6)) - 1) * 100;

  const h20 = bars.slice(idx - 19, idx + 1);
  const h5 = bars.slice(idx - 4, idx + 1);
  const avgVol = h20.reduce((s, b) => s + b.volume, 0) / 20 || 1;
  const rvol = cur.volume / avgVol;

  const hi20 = Math.max(...h20.map((b) => b.high));
  const lo20 = Math.min(...h20.map((b) => b.low));
  const rng20 = Math.max(hi20 - lo20, 1e-6);
  const rng5 = Math.max(...h5.map((b) => b.high)) - Math.min(...h5.map((b) => b.low));
  const compression = rng5 / rng20;
  const posInRange = (spot - lo20) / rng20;
  const clv = (cur.close - cur.low) / Math.max(cur.high - cur.low, 1e-6);

  // Standardized feature vector (bounded so no single feature dominates distance)
  return [
    Math.max(-3, Math.min(3, ret5 / 5)),
    Math.max(-3, Math.min(3, ret10 / 8)),
    Math.max(-2, Math.min(3, (rvol - 1) / 0.8)),
    Math.max(0, Math.min(2, compression * 2)),
    posInRange * 2 - 1,
    clv * 2 - 1,
  ];
}

function euclidean(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function analyzePatternMemory(
  symbol: string,
  bars: SeedBar[],
  maxMatches = 25,
): PatternMemoryReport {
  if (bars.length < 55) {
    return {
      symbol,
      available: false,
      matchesFound: 0,
      positive5dCount: 0,
      positive5dRatePct: 0,
      avgForward3dPct: 0,
      avgForward5dPct: 0,
      avgForward10dPct: 0,
      avgMfe5dPct: 0,
      avgMae5dPct: 0,
      summaryAr: "البيانات التاريخية غير كافية لمقارنة الأنماط (مطلوب ≥ 55 شمعة).",
      disclaimerAr: "مقارنة تاريخية استرشادية وليست ضماناً لتكرار النتيجة.",
      topMatches: [],
    };
  }

  const nowIdx = bars.length - 1;
  const targetFp = fingerprint(bars, nowIdx);
  if (!targetFp) {
    return {
      symbol,
      available: false,
      matchesFound: 0,
      positive5dCount: 0,
      positive5dRatePct: 0,
      avgForward3dPct: 0,
      avgForward5dPct: 0,
      avgForward10dPct: 0,
      avgMfe5dPct: 0,
      avgMae5dPct: 0,
      summaryAr: "تعذّر حساب بصمة النمط الحالي.",
      disclaimerAr: "مقارنة تاريخية استرشادية وليست ضماناً لتكرار النتيجة.",
      topMatches: [],
    };
  }

  const scored: Array<{ idx: number; dist: number }> = [];
  // Keep >= 11 bars after each historical match to measure +3/+5/+10d outcomes honestly
  for (let i = 20; i < bars.length - 11; i++) {
    const fp = fingerprint(bars, i);
    if (!fp) continue;
    const dist = euclidean(targetFp, fp);
    scored.push({ idx: i, dist });
  }

  scored.sort((a, b) => a.dist - b.dist);

  // De-cluster: pick top analogues spaced at least 5 bars apart so one episode isn't counted 5 times
  const chosen: Array<{ idx: number; dist: number }> = [];
  for (const cand of scored) {
    if (cand.dist > 2.4 && chosen.length >= 8) break;
    if (chosen.some((c) => Math.abs(c.idx - cand.idx) < 5)) continue;
    chosen.push(cand);
    if (chosen.length >= maxMatches) break;
  }

  const analogues: HistoricalAnalogue[] = chosen.map(({ idx, dist }) => {
    const entry = bars[idx]!.close;
    const fwd3 = ((bars[idx + 3]!.close / entry) - 1) * 100;
    const fwd5 = ((bars[idx + 5]!.close / entry) - 1) * 100;
    const fwd10 = ((bars[idx + 10]!.close / entry) - 1) * 100;
    const seg5 = bars.slice(idx + 1, idx + 6);
    const mfe5 = ((Math.max(...seg5.map((b) => b.high)) / entry) - 1) * 100;
    const mae5 = ((Math.min(...seg5.map((b) => b.low)) / entry) - 1) * 100;
    const simPct = Math.max(0, Math.min(99, Math.round((1 / (1 + dist * 0.45)) * 100)));
    return {
      matchTime: bars[idx]!.time,
      similarityPct: simPct,
      forward3dPct: Number(fwd3.toFixed(2)),
      forward5dPct: Number(fwd5.toFixed(2)),
      forward10dPct: Number(fwd10.toFixed(2)),
      mfe5dPct: Number(mfe5.toFixed(2)),
      mae5dPct: Number(mae5.toFixed(2)),
    };
  });

  const n = analogues.length;
  const pos5 = analogues.filter((a) => a.forward5dPct > 0).length;
  const avg = (arr: number[]) => (arr.length ? Number((arr.reduce((x, y) => x + y, 0) / arr.length).toFixed(2)) : 0);
  const avg3 = avg(analogues.map((a) => a.forward3dPct));
  const avg5 = avg(analogues.map((a) => a.forward5dPct));
  const avg10 = avg(analogues.map((a) => a.forward10dPct));
  const avgMfe = avg(analogues.map((a) => a.mfe5dPct));
  const avgMae = avg(analogues.map((a) => a.mae5dPct));
  const posRate = n ? Number(((pos5 / n) * 100).toFixed(1)) : 0;

  return {
    symbol,
    available: n > 0,
    matchesFound: n,
    positive5dCount: pos5,
    positive5dRatePct: posRate,
    avgForward3dPct: avg3,
    avgForward5dPct: avg5,
    avgForward10dPct: avg10,
    avgMfe5dPct: avgMfe,
    avgMae5dPct: avgMae,
    summaryAr: `الحالة الحالية تشبه ${n} حالة سابقة، ${pos5} منها (${posRate}%) سجلت حركة إيجابية خلال 5 جلسات بمتوسط ${avg5 >= 0 ? "+" : ""}${avg5}%.`,
    disclaimerAr: "مقارنة إحصائية تاريخية فقط — لا تُعد ضماناً لتكرار النتيجة.",
    topMatches: analogues.slice(0, 6),
  };
}
