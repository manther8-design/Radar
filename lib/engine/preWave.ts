// ============================================================
// PRE-WAVE SNIPER — coil / sweep / absorb / spark before impulse
// Both sides: buy setups at lows, sell setups at highs.
// ============================================================

import type { FootprintCandle, FlowBar } from "@/lib/types/market";
import { findPivots } from "@/lib/engine/pivots";

export type PreWavePhase = "idle" | "coil" | "primed" | "trigger";
export type PreWaveSide = "buy" | "sell" | "none";

export interface PreWaveFactor {
  id: string;
  label: string;
  weight: number;
  detail: string;
}

export interface PreWaveState {
  readiness: number;
  side: PreWaveSide;
  phase: PreWavePhase;
  armed: boolean;
  label: string;
  summary: string;
  factors: PreWaveFactor[];
  entryZone: { from: number; to: number } | null;
  invalidation: number | null;
  reasons: string[];
}

export const IDLE_PRE_WAVE: PreWaveState = {
  readiness: 0,
  side: "none",
  phase: "idle",
  armed: false,
  label: "بانتظار اتجاه",
  summary: "لا تجهيز موجة بعد",
  factors: [],
  entryZone: null,
  invalidation: null,
  reasons: ["Building…"],
};

export interface PreWaveInput {
  candles: FootprintCandle[];
  flowBars?: FlowBar[];
  price?: number | null;
  armAt?: number;
}

function atr(candles: FootprintCandle[], n = 14): number {
  const slice = candles.slice(-Math.max(n + 1, 2));
  if (slice.length < 2) return (candles.at(-1)?.close ?? 1) * 0.004;
  let sum = 0;
  for (let i = 1; i < slice.length; i++) {
    const c = slice[i]!;
    const p = slice[i - 1]!;
    sum += Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
  }
  return sum / (slice.length - 1);
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function detectCoil(candles: FootprintCandle[]): PreWaveFactor | null {
  if (candles.length < 24) return null;
  const prior = candles.slice(-24, -8);
  const recent = candles.slice(-8);
  const priorRange = mean(prior.map((c) => c.high - c.low));
  const recentRange = mean(recent.map((c) => c.high - c.low));
  if (priorRange <= 0 || recentRange >= priorRange * 0.62) return null;
  const compress = 1 - recentRange / priorRange;
  return {
    id: "coil",
    label: "انضغاط",
    weight: compress >= 0.55 ? 22 : 16,
    detail: `نطاق ${(compress * 100).toFixed(0)}% أضيق من السابق`,
  };
}

function detectSweep(
  candles: FootprintCandle[],
  a: number,
): { factor: PreWaveFactor; side: PreWaveSide } | null {
  if (candles.length < 16) return null;
  const hist = candles.slice(0, -1);
  const pivots = findPivots(hist, 1, 1);
  const lastHigh = [...pivots].reverse().find((p) => p.kind === "high");
  const lastLow = [...pivots].reverse().find((p) => p.kind === "low");
  for (const bar of candles.slice(-3)) {
    if (lastLow && bar.low < lastLow.price - a * 0.02 && bar.close > lastLow.price) {
      return {
        side: "buy",
        factor: {
          id: "sweep-low",
          label: "كنس سيولة تحت القاع",
          weight: 26,
          detail: `اختراق وهمي للقاع ثم استعادة`,
        },
      };
    }
    if (lastHigh && bar.high > lastHigh.price + a * 0.02 && bar.close < lastHigh.price) {
      return {
        side: "sell",
        factor: {
          id: "sweep-high",
          label: "كنس سيولة فوق القمة",
          weight: 26,
          detail: `اختراق وهمي للقمة ثم رفض`,
        },
      };
    }
  }
  return null;
}

function detectAbsorption(candles: FootprintCandle[]): { factor: PreWaveFactor; side: PreWaveSide } | null {
  if (candles.length < 12) return null;
  const prior = candles.slice(-12, -2);
  const avgVol = mean(prior.map((c) => c.volume || 0));
  const last = candles[candles.length - 1]!;
  const prev = candles[candles.length - 2]!;
  if (avgVol <= 0) return null;
  const climax = (last.volume || 0) >= avgVol * 1.8;
  const range = Math.max(last.high - last.low, 1e-9);
  const body = Math.abs(last.close - last.open) / range;
  // High volume, small body near extreme = absorption
  if (!climax || body > 0.45) return null;
  if (last.low <= Math.min(prev.low, last.open, last.close) && last.close >= last.open) {
    return {
      side: "buy",
      factor: {
        id: "absorb-bid",
        label: "امتصاص عند الطلب",
        weight: 20,
        detail: `حجم ${(last.volume / avgVol).toFixed(1)}× مع جسم ضعيف عند القاع`,
      },
    };
  }
  if (last.high >= Math.max(prev.high, last.open, last.close) && last.close <= last.open) {
    return {
      side: "sell",
      factor: {
        id: "absorb-ask",
        label: "امتصاص عند العرض",
        weight: 20,
        detail: `حجم ${(last.volume / avgVol).toFixed(1)}× مع جسم ضعيف عند القمة`,
      },
    };
  }
  return null;
}

function detectSpark(
  candles: FootprintCandle[],
  side: PreWaveSide,
): PreWaveFactor | null {
  if (candles.length < 10 || side === "none") return null;
  const prior = candles.slice(-9, -1);
  const avgRange = mean(prior.map((c) => c.high - c.low));
  const last = candles[candles.length - 1]!;
  const range = last.high - last.low;
  if (avgRange <= 0 || range < avgRange * 1.55) return null;
  if (side === "buy" && last.close > last.open && last.close >= last.low + range * 0.6) {
    return {
      id: "spark-up",
      label: "شرارة صعود",
      weight: 24,
      detail: `توسع ${(range / avgRange).toFixed(1)}× صعوداً`,
    };
  }
  if (side === "sell" && last.close < last.open && last.close <= last.high - range * 0.6) {
    return {
      id: "spark-down",
      label: "شرارة هبوط",
      weight: 24,
      detail: `توسع ${(range / avgRange).toFixed(1)}× هبوطاً`,
    };
  }
  return null;
}

function detectDeltaBuild(
  candles: FootprintCandle[],
  flowBars?: FlowBar[],
): { factor: PreWaveFactor; side: PreWaveSide } | null {
  // Prefer short flow window; fallback to candle deltas
  if (flowBars && flowBars.length >= 30) {
    const win = flowBars.slice(-30);
    const delta = win.reduce((s, b) => s + (b.buyVolume - b.sellVolume), 0);
    const vol = win.reduce((s, b) => s + b.volume, 0);
    if (vol <= 0) return null;
    const share = delta / vol;
    if (share >= 0.18) {
      return {
        side: "buy",
        factor: { id: "delta-build", label: "بناء دلتا شراء", weight: 14, detail: `دلتا قوية ${(share * 100).toFixed(0)}%` },
      };
    }
    if (share <= -0.18) {
      return {
        side: "sell",
        factor: { id: "delta-build", label: "بناء دلتا بيع", weight: 14, detail: `دلتا قوية ${(Math.abs(share) * 100).toFixed(0)}%` },
      };
    }
  }
  if (candles.length >= 8) {
    const d = candles.slice(-8).reduce((s, c) => s + (c.delta ?? 0), 0);
    if (d > 0) return { side: "buy", factor: { id: "delta-build", label: "دلتا شموع موجبة", weight: 10, detail: "تراكم دلتا صاعدة" } };
    if (d < 0) return { side: "sell", factor: { id: "delta-build", label: "دلتا شموع سالبة", weight: 10, detail: "تراكم دلتا هابطة" } };
  }
  return null;
}

export function detectPreWave(input: PreWaveInput): PreWaveState {
  const armAt = input.armAt ?? 64;
  const candles = input.candles.filter((c) => Number.isFinite(c.close));
  if (candles.length < 16) return { ...IDLE_PRE_WAVE };

  const price = input.price ?? candles[candles.length - 1]!.close;
  const a = atr(candles);
  const factors: PreWaveFactor[] = [];
  let buyVotes = 0;
  let sellVotes = 0;

  const coil = detectCoil(candles);
  if (coil) factors.push(coil);

  const sweep = detectSweep(candles, a);
  if (sweep) {
    factors.push(sweep.factor);
    if (sweep.side === "buy") buyVotes += 2;
    else sellVotes += 2;
  }

  const absorb = detectAbsorption(candles);
  if (absorb) {
    factors.push(absorb.factor);
    if (absorb.side === "buy") buyVotes += 2;
    else sellVotes += 2;
  }

  const delta = detectDeltaBuild(candles, input.flowBars);
  if (delta) {
    factors.push(delta.factor);
    if (delta.side === "buy") buyVotes += 1;
    else sellVotes += 1;
  }

  let side: PreWaveSide =
    buyVotes > sellVotes ? "buy" : sellVotes > buyVotes ? "sell" : "none";

  // Location bias when votes tied: prefer side near extreme
  if (side === "none" && candles.length >= 20) {
    const hi = Math.max(...candles.slice(-30).map((c) => c.high));
    const lo = Math.min(...candles.slice(-30).map((c) => c.low));
    const span = Math.max(hi - lo, 1e-9);
    if (price <= lo + span * 0.35) side = "buy";
    else if (price >= hi - span * 0.35) side = "sell";
  }

  const spark = detectSpark(candles, side);
  if (spark) factors.push(spark);

  const readiness = Math.max(
    0,
    Math.min(100, Math.round(factors.reduce((s, f) => s + f.weight, 0) * 0.9)),
  );

  const hasCoil = factors.some((f) => f.id === "coil");
  const hasSweepOrAbsorb = factors.some((f) => f.id.startsWith("sweep") || f.id.startsWith("absorb"));
  const hasSpark = Boolean(spark);

  let phase: PreWavePhase = "idle";
  if (hasSpark && readiness >= armAt * 0.85) phase = "trigger";
  else if (hasSweepOrAbsorb && readiness >= 45) phase = "primed";
  else if (hasCoil || readiness >= 30) phase = "coil";

  const armed =
    side !== "none" &&
    readiness >= armAt &&
    (phase === "trigger" || (phase === "primed" && hasSweepOrAbsorb && hasCoil));

  const last = candles[candles.length - 1]!;
  const periodHi = Math.max(...candles.slice(-24).map((c) => c.high));
  const periodLo = Math.min(...candles.slice(-24).map((c) => c.low));

  const label = armed
    ? side === "buy"
      ? `مسلّح صعود ${readiness}%`
      : `مسلّح هبوط ${readiness}%`
    : phase === "trigger"
      ? `شرارة ${readiness}%`
      : phase === "primed"
        ? `جاهزة ${readiness}%`
        : phase === "coil"
          ? `انضغاط ${readiness}%`
          : `انتظار ${readiness}%`;

  const summary = armed
    ? side === "buy"
      ? "تجهيز موجة صعود مسلّح — ادخل مع كسر القمة المحلية"
      : "تجهيز موجة هبوط مسلّح — ادخل مع كسر القاع المحلي"
    : phase === "primed"
      ? "الموجة مُجهَّزة — انتظر الشرارة"
      : phase === "coil"
        ? "انضغاط قبل الانطلاق — راقب الكنس/الامتصاص"
        : "لا تجهيز موجة واضح بعد";

  return {
    readiness,
    side,
    phase: armed && phase === "primed" ? "primed" : phase,
    armed,
    label,
    summary,
    factors: factors.sort((a, b) => b.weight - a.weight).slice(0, 6),
    entryZone:
      side !== "none" && (armed || phase === "primed" || phase === "trigger")
        ? side === "buy"
          ? { from: periodLo, to: Math.max(last.close, last.open) }
          : { from: Math.min(last.close, last.open), to: periodHi }
        : null,
    invalidation:
      armed || phase === "trigger"
        ? side === "buy"
          ? periodLo - a * 0.3
          : periodHi + a * 0.3
        : null,
    reasons: factors.length
      ? factors
          .sort((a, b) => b.weight - a.weight)
          .slice(0, 4)
          .map((f) => f.label)
      : ["لا عوامل"],
  };
}
