// ============================================================
// PHASE 4.4–4.5 + #6, #7, #9, #10, #27:
// - Absorption Engine (0-100 Score, 9 factors)
// - Liquidity Intelligence (No-L2 Safe Execution Density)
// - Liquidity Sweep & Stop Hunt Detector (0-100 Quality)
// - Early Distribution & Exit Warning (4 Levels: 🟡 🟠 🔴 ⛔)
// - Pre-Wave Sniper (Stages 0–7)
// - Price Explosion Detector (Levels 1–8)
// ============================================================

import type { SeedBar } from "@/lib/engine/historySeed";
import type { TradeIntelligenceReport } from "@/lib/engine/v4/tradeIntelligence";

export interface AbsorptionReport {
  side: "BUY_ABSORPTION" | "SELL_ABSORPTION" | "NONE";
  score: number; // 0..100
  source: "REAL_TAPE" | "OHLCV_EXECUTION_INFERENCE";
  durationBars: number;
  summaryAr: string;
}

export interface LiquidityNoL2Report {
  hasL2OrderBook: false;
  disclosureAr: string;
  densityZones: Array<{ price: number; touches: number; volume: number }>;
  stallZone: boolean;
  spreadExpansionRisk: "LOW" | "MODERATE" | "HIGH";
}

export interface SweepStopHuntReport {
  type: "SWEEP_LOW_RECLAIM" | "SWEEP_HIGH_REJECT" | "FALSE_BREAKOUT" | "FAILED_BREAKDOWN" | "NONE";
  qualityScore: number; // 0..100
  level: number | null;
  reclaimedFast: boolean;
  summaryAr: string;
}

export type DistributionWarningLevel =
  | "NONE"
  | "MOMENTUM_WEAK"      // 🟡 ضعف الزخم
  | "DISTRIBUTION"       // 🟠 توزيع محتمل
  | "INSTITUTIONAL_SELL" // 🔴 ضغط بيع مؤسسي محتمل
  | "STRUCTURAL_BREAK";  // ⛔ خطر انهيار هيكلي

export interface DistributionReport {
  score: number; // 0..100
  level: DistributionWarningLevel;
  badge: string;
  labelAr: string;
  cuesHit: string[];
  disclaimerAr: string;
}

export interface PreWaveStageReport {
  stage: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  labelAr: string;
  labelEn: string;
  inTargetZone: boolean; // Stages 1–3 (ideal early detection window)
  compressionPct: number;
  volumeDryUp: boolean;
}

export interface PriceExplosionReport {
  level: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  labelAr: string;
  inIdealWindow: boolean; // Levels 2–4
  confluences: number;
}

export interface InstitutionalSuiteReport {
  absorption: AbsorptionReport;
  liquidity: LiquidityNoL2Report;
  sweep: SweepStopHuntReport;
  distribution: DistributionReport;
  preWaveStage: PreWaveStageReport;
  explosion: PriceExplosionReport;
}

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

export function analyzeInstitutionalSuite(
  bars: SeedBar[],
  opts: {
    spot: number;
    atr: number;
    rvol: number;
    velocityMult: number;
    isEarlyAccum: boolean;
    accumScore: number;
    ret5: number;
    ret10: number;
    tradeIntel?: TradeIntelligenceReport | null;
  },
): InstitutionalSuiteReport {
  const n = bars.length;
  const last = bars[n - 1]!;
  const prev = bars[n - 2] ?? last;
  const h20 = bars.slice(-20);
  const hi20 = Math.max(...h20.map((b) => b.high));
  const lo20 = Math.min(...h20.map((b) => b.low));
  const h5 = bars.slice(-5);
  const rng5Pct = ((Math.max(...h5.map((b) => b.high)) - Math.min(...h5.map((b) => b.low))) / Math.max(opts.spot, 1e-6)) * 100;
  const rng20Pct = ((hi20 - lo20) / Math.max(opts.spot, 1e-6)) * 100 || 1;
  const compressionRatio = rng5Pct / rng20Pct;

  const avg20Vol = h20.reduce((s, b) => s + b.volume, 0) / Math.max(h20.length, 1) || 1;
  const prior5Vol = bars.slice(-10, -5).reduce((s, b) => s + b.volume, 0) / 5 || avg20Vol;
  const volumeDryUp = prior5Vol < avg20Vol * 0.8 && opts.rvol >= 1.25;

  const ti = opts.tradeIntel;
  const hasTape = Boolean(ti?.available && ti.delta.available);
  const distSupPct = ((opts.spot - lo20) / Math.max(opts.spot, 1e-6)) * 100;
  const distResPct = ((hi20 - opts.spot) / Math.max(opts.spot, 1e-6)) * 100;

  // --- 1. Absorption Engine (0–100 Score, 9 factors) ---
  let buyAbsBars = 0;
  let sellAbsBars = 0;
  for (const b of bars.slice(-4)) {
    const r = Math.max(b.high - b.low, 1e-6);
    const body = Math.abs(b.close - b.open);
    const lw = (Math.min(b.open, b.close) - b.low) / r;
    const uw = (b.high - Math.max(b.open, b.close)) / r;
    const clv = (b.close - b.low) / r;
    const vSpike = b.volume / avg20Vol;
    if (vSpike >= 1.35 && (lw >= 0.35 || clv >= 0.64) && body / r <= 0.58) buyAbsBars++;
    if (vSpike >= 1.35 && (uw >= 0.35 || clv <= 0.36) && body / r <= 0.58) sellAbsBars++;
  }

  let absSide: AbsorptionReport["side"] = "NONE";
  let absScore = 0;
  const tapeFlatNegDelta = hasTape && ti!.delta.marketState === "FLAT_DELTA_NEG";
  const tapeFlatPosDelta = hasTape && ti!.delta.marketState === "FLAT_DELTA_POS";

  if (buyAbsBars > 0 || tapeFlatNegDelta) {
    absSide = "BUY_ABSORPTION";
    absScore = Math.round(
      clamp(
        22 +
          Math.min(22, (opts.rvol - 1) * 14) +
          (buyAbsBars * 12) +
          (distSupPct <= 5 ? 14 : 5) +
          (opts.velocityMult >= 1.3 ? 10 : 0) +
          (tapeFlatNegDelta ? 20 : 0) +
          (ti?.largeTrades.repeatedLargeBuying ? 10 : 0),
      ),
    );
  } else if (sellAbsBars > 0 || tapeFlatPosDelta) {
    absSide = "SELL_ABSORPTION";
    absScore = Math.round(
      clamp(
        22 +
          Math.min(22, (opts.rvol - 1) * 14) +
          (sellAbsBars * 12) +
          (distResPct <= 5 ? 14 : 5) +
          (opts.velocityMult >= 1.3 ? 10 : 0) +
          (tapeFlatPosDelta ? 20 : 0) +
          (ti?.largeTrades.repeatedLargeSelling ? 10 : 0),
      ),
    );
  }

  const absorption: AbsorptionReport = {
    side: absSide,
    score: absScore,
    source: hasTape ? "REAL_TAPE" : "OHLCV_EXECUTION_INFERENCE",
    durationBars: absSide === "BUY_ABSORPTION" ? buyAbsBars : absSide === "SELL_ABSORPTION" ? sellAbsBars : 0,
    summaryAr:
      absSide === "BUY_ABSORPTION"
        ? `امتصاص بيع محتمل (${absScore}/100 · ${buyAbsBars} شموع)`
        : absSide === "SELL_ABSORPTION"
          ? `امتصاص شراء عند المقاومة (${absScore}/100 · ${sellAbsBars} شموع)`
          : "لا يوجد امتصاص واضح حالياً",
  };

  // --- 2. Liquidity Intelligence (No-L2 Safe Execution Density) ---
  const binStep = Math.max(opts.atr * 0.35, opts.spot * 0.004, 0.05);
  const buckets = new Map<number, { touches: number; volume: number }>();
  for (const b of h20) {
    const key = Number((Math.round(b.close / binStep) * binStep).toFixed(2));
    const cur = buckets.get(key) ?? { touches: 0, volume: 0 };
    cur.touches += 1;
    cur.volume += b.volume;
    buckets.set(key, cur);
  }
  const densityZones = [...buckets.entries()]
    .map(([price, v]) => ({ price, touches: v.touches, volume: Math.round(v.volume) }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 3);
  const stallZone = opts.rvol >= 1.5 && Math.abs(((last.close - prev.close) / Math.max(prev.close, 1e-6)) * 100) <= 0.6;
  const liquidity: LiquidityNoL2Report = {
    hasL2OrderBook: false,
    disclosureAr: "استنتاج من كثافة التنفيذ والشموع فقط — ليس دفتر أوامر L2 حقيقياً.",
    densityZones,
    stallZone,
    spreadExpansionRisk: opts.atr / Math.max(opts.spot, 1e-6) > 0.05 ? "HIGH" : opts.atr / Math.max(opts.spot, 1e-6) > 0.025 ? "MODERATE" : "LOW",
  };

  // --- 3. Liquidity Sweep & Stop Hunt Detection (Section #7) ---
  const prior14 = bars.slice(-15, -1);
  const swingHi = Math.max(...prior14.map((b) => b.high));
  const swingLo = Math.min(...prior14.map((b) => b.low));
  let sweepType: SweepStopHuntReport["type"] = "NONE";
  let sweepLevel: number | null = null;
  let sweepScore = 0;
  let reclaimedFast = false;

  if (last.low < swingLo && last.close > swingLo) {
    sweepType = "SWEEP_LOW_RECLAIM";
    sweepLevel = Number(swingLo.toFixed(2));
    reclaimedFast = true;
    sweepScore = Math.round(
      clamp(45 + (opts.rvol >= 1.4 ? 20 : 8) + (absSide === "BUY_ABSORPTION" ? 18 : 0) + (ti?.delta.deltaTrend === "REVERSAL_UP" ? 17 : 0)),
    );
  } else if (last.high > swingHi && last.close < swingHi) {
    sweepType = "FALSE_BREAKOUT";
    sweepLevel = Number(swingHi.toFixed(2));
    reclaimedFast = true;
    sweepScore = Math.round(
      clamp(45 + (opts.rvol >= 1.4 ? 20 : 8) + (absSide === "SELL_ABSORPTION" ? 18 : 0) + (ti?.delta.deltaTrend === "REVERSAL_DOWN" ? 17 : 0)),
    );
  } else if (prev.low < swingLo && last.close > swingLo && last.close > prev.high) {
    sweepType = "FAILED_BREAKDOWN";
    sweepLevel = Number(swingLo.toFixed(2));
    reclaimedFast = true;
    sweepScore = Math.round(clamp(42 + (opts.rvol >= 1.3 ? 18 : 6) + (absSide === "BUY_ABSORPTION" ? 16 : 0)));
  }

  const sweep: SweepStopHuntReport = {
    type: sweepType,
    qualityScore: sweepScore,
    level: sweepLevel,
    reclaimedFast,
    summaryAr:
      sweepType === "SWEEP_LOW_RECLAIM"
        ? `اجتياح سيولة تحت ${sweepLevel} ثم استعادة سريعة (${sweepScore}/100)`
        : sweepType === "FALSE_BREAKOUT"
          ? `اختراق كاذب فوق ${sweepLevel} وعودة للنطاق (${sweepScore}/100)`
          : sweepType === "FAILED_BREAKDOWN"
            ? `كسر هابط فاشل عند ${sweepLevel} (${sweepScore}/100)`
            : "لا يوجد Sweep حالياً",
  };

  // --- 4. Early Distribution & Exit Warning Engine (Section #9 — 4 Warning Levels) ---
  const cues: string[] = [];
  let distScore = 0;
  const lowerHighs = bars.length >= 10 && Math.max(...bars.slice(-5).map((b) => b.high)) < Math.max(...bars.slice(-10, -5).map((b) => b.high));
  const brokeSupport = last.close < swingLo;
  const highVolNoAdvance = opts.rvol >= 1.5 && opts.ret5 <= 0.4;

  if (absSide === "SELL_ABSORPTION") {
    distScore += 22;
    cues.push("Sell Absorption عند المقاومة");
  }
  if (ti?.largeTrades.repeatedLargeSelling) {
    distScore += 22;
    cues.push("تكرار صفقات بيع كبيرة");
  }
  if (hasTape && (ti!.delta.deltaTrend === "ACCELERATING_DOWN" || ti!.delta.deltaDivergence === "BEARISH")) {
    distScore += 18;
    cues.push("تراجع CVD / دايفرجنس هابط");
  }
  if (highVolNoAdvance) {
    distScore += 15;
    cues.push("حجم مرتفع دون تقدم السعر");
  }
  if (lowerHighs) {
    distScore += 14;
    cues.push("تكوّن قمم هابطة (Lower Highs)");
  }
  if (sweepType === "FALSE_BREAKOUT") {
    distScore += 15;
    cues.push("فشل اختراق المقاومة");
  }
  if (brokeSupport) {
    distScore += 26;
    cues.push("كسر دعم رئيسي");
  }
  distScore = Math.round(clamp(distScore));

  let distLevel: DistributionWarningLevel = "NONE";
  let badge = "—";
  let labelAr = "لا توجد إشارات توزيع";
  if (brokeSupport && distScore >= 65) {
    distLevel = "STRUCTURAL_BREAK";
    badge = "⛔ خطر انهيار هيكلي";
    labelAr = "خطر انهيار هيكلي — كسر دعم مع ضغط بيع";
  } else if (distScore >= 58) {
    distLevel = "INSTITUTIONAL_SELL";
    badge = "🔴 ضغط بيع مؤسسي محتمل";
    labelAr = "ضغط بيع محتمل (استدلال من بيانات التنفيذ والحجم)";
  } else if (distScore >= 38) {
    distLevel = "DISTRIBUTION";
    badge = "🟠 توزيع محتمل";
    labelAr = "علامات توزيع محتملة — راقب الإلغاء";
  } else if (distScore >= 20) {
    distLevel = "MOMENTUM_WEAK";
    badge = "🟡 ضعف الزخم";
    labelAr = "ضعف في زخم الصعود";
  }

  const distribution: DistributionReport = {
    score: distScore,
    level: distLevel,
    badge,
    labelAr,
    cuesHit: cues,
    disclaimerAr: "استدلالات من نشاط البيانات الظاهرة وليست إثباتاً لبيع جهة محددة.",
  };

  // --- 5. Pre-Wave Sniper — Stages 0 to 7 (Section #10) ---
  let stage: PreWaveStageReport["stage"] = 0;
  if (distLevel === "STRUCTURAL_BREAK" || distLevel === "INSTITUTIONAL_SELL" || opts.ret10 >= 22) {
    stage = 7;
  } else if (opts.ret5 >= 11 || opts.ret10 >= 16) {
    stage = 6;
  } else if (opts.ret5 >= 5.5 && opts.rvol >= 1.3) {
    stage = 5;
  } else if ((last.close > swingHi * 0.995 && opts.rvol >= 1.5) || sweepType === "SWEEP_LOW_RECLAIM") {
    stage = 4;
  } else if (compressionRatio <= 0.45 && (opts.isEarlyAccum || volumeDryUp)) {
    stage = 3;
  } else if (opts.isEarlyAccum || opts.accumScore >= 52) {
    stage = 2;
  } else if (opts.rvol >= 1.35 || opts.velocityMult >= 1.35) {
    stage = 1;
  }

  const stageNames: Record<PreWaveStageReport["stage"], [string, string]> = {
    0: ["Stage 0 · سهم طبيعي", "Stage 0 · Normal"],
    1: ["Stage 1 · بداية نشاط غير معتاد", "Stage 1 · Early Unusual Activity"],
    2: ["Stage 2 · تجميع محتمل", "Stage 2 · Potential Accumulation"],
    3: ["Stage 3 · ضغط وتضييق قبل الحركة", "Stage 3 · Pre-Move Compression"],
    4: ["Stage 4 · بداية انطلاق", "Stage 4 · Launch Start"],
    5: ["Stage 5 · حركة مؤكدة", "Stage 5 · Confirmed Move"],
    6: ["Stage 6 · حركة ممتدة", "Stage 6 · Extended Move"],
    7: ["Stage 7 · إرهاق أو توزيع محتمل", "Stage 7 · Exhaustion / Distribution"],
  };

  const preWaveStage: PreWaveStageReport = {
    stage,
    labelAr: stageNames[stage][0],
    labelEn: stageNames[stage][1],
    inTargetZone: stage >= 1 && stage <= 3,
    compressionPct: Number((compressionRatio * 100).toFixed(0)),
    volumeDryUp,
  };

  // --- 6. Price Explosion Detector — Levels 1 to 8 (Section #27) ---
  const confluences = [
    opts.rvol >= 1.5,
    opts.velocityMult >= 1.4,
    compressionRatio <= 0.5,
    opts.isEarlyAccum,
    absSide === "BUY_ABSORPTION",
    sweepType === "SWEEP_LOW_RECLAIM" || sweepType === "FAILED_BREAKDOWN",
    hasTape && (ti!.delta.deltaTrend === "ACCELERATING_UP" || ti!.delta.deltaTrend === "REVERSAL_UP"),
    Boolean(ti?.largeTrades.repeatedLargeBuying),
  ].filter(Boolean).length;

  let expLevel: PriceExplosionReport["level"] = 1;
  if (stage === 7) expLevel = 8;
  else if (stage === 6) expLevel = 7;
  else if (stage === 5) expLevel = 6;
  else if (stage === 4) expLevel = 5;
  else if (confluences >= 4 && distResPct <= 3.5) expLevel = 4;
  else if (confluences >= 3 || stage === 3) expLevel = 3;
  else if (confluences >= 2 || stage === 2) expLevel = 2;
  else expLevel = 1;

  const expNames: Record<PriceExplosionReport["level"], string> = {
    1: "Level 1 · نشاط غير طبيعي",
    2: "Level 2 · بداية تغير تدفق",
    3: "Level 3 · تجميع أو ضغط محتمل",
    4: "Level 4 · اقتراب محفز / اختراق",
    5: "Level 5 · بداية الحركة",
    6: "Level 6 · تأكيد الانطلاق",
    7: "Level 7 · الحركة ممتدة",
    8: "Level 8 · احتمال إرهاق الحركة",
  };

  const explosion: PriceExplosionReport = {
    level: expLevel,
    labelAr: expNames[expLevel],
    inIdealWindow: expLevel >= 2 && expLevel <= 4,
    confluences,
  };

  return {
    absorption,
    liquidity,
    sweep,
    distribution,
    preWaveStage,
    explosion,
  };
}
