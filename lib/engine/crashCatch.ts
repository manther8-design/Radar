// ============================================================
// CRASH CATCH — Vertical dump (↓) + rocket (↑) before the cliff
// ============================================================

import type { FootprintCandle } from "@/lib/types/market";
import { findPivots } from "@/lib/engine/pivots";

export type CrashPhase = "idle" | "extended" | "exhausting" | "cracking" | "armed";
export type CrashSide = "buy" | "sell" | "none";

export interface CrashFactor {
  id: string;
  label: string;
  weight: number;
  detail: string;
}

export interface CrashCatchState {
  risk: number;
  dumpRisk: number;
  rocketRisk: number;
  side: CrashSide;
  phase: CrashPhase;
  armed: boolean;
  label: string;
  summary: string;
  factors: CrashFactor[];
  entryZone: { from: number; to: number } | null;
  invalidation: number | null;
  /** Measured target (dump or rocket). */
  dumpTarget: number | null;
  reasons: string[];
}

export const IDLE_CRASH_CATCH: CrashCatchState = {
  risk: 0,
  dumpRisk: 0,
  rocketRisk: 0,
  side: "none",
  phase: "idle",
  armed: false,
  label: "لا خطر عمودي",
  summary: "لا تجهيز سقوط أو صعود عمودي بعد",
  factors: [],
  entryZone: null,
  invalidation: null,
  dumpTarget: null,
  reasons: ["Building…"],
};

export interface CrashCatchInput {
  candles: FootprintCandle[];
  price?: number | null;
  vwap?: number | null;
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

function phaseOf(risk: number, hasCrack: boolean, hasExhaust: boolean, hasFailed: boolean): CrashPhase {
  if (risk >= 58 && (hasCrack || (hasExhaust && hasFailed))) return "armed";
  if (hasCrack) return "cracking";
  if (hasExhaust || hasFailed) return "exhausting";
  if (risk >= 32) return "extended";
  return "idle";
}

function score(factors: CrashFactor[]): number {
  return Math.max(0, Math.min(100, Math.round(factors.reduce((s, f) => s + f.weight, 0) * 0.88)));
}

function collectSell(candles: FootprintCandle[], a: number, price: number, vwap: number | null | undefined) {
  const factors: CrashFactor[] = [];
  const push = (f: CrashFactor | null) => {
    if (f) factors.push(f);
  };

  // Extension at highs
  if (candles.length >= 20) {
    const window = candles.slice(-40);
    const hi = Math.max(...window.map((c) => c.high));
    const dist = (hi - price) / Math.max(a, 1e-9);
    if (dist <= 1.15) {
      const touches = window.filter((c) => c.high >= hi - a * 0.15).length;
      const weight = dist <= 0.35 ? 22 : dist <= 0.7 ? 16 : 11;
      push({
        id: "extension",
        label: "امتداد عند القمة",
        weight: touches >= 3 ? weight + 4 : weight,
        detail: `قرب القمة · ${touches} لمسات · ${dist.toFixed(2)} ATR`,
      });
    }
  }

  // Exhaustion at highs
  let exh: CrashFactor | null = null;
  {
    const look = candles.slice(-4);
    const prior = candles.slice(-16, -4);
    const avgVol = mean(prior.map((c) => c.volume || 0));
    const hi = Math.max(...candles.slice(-30).map((c) => c.high));
    for (let i = look.length - 1; i >= 0; i--) {
      const c = look[i]!;
      const range = Math.max(c.high - c.low, 1e-9);
      const upper = c.high - Math.max(c.open, c.close);
      const nearHigh = c.high >= hi - range * 0.5;
      const wick = upper / range >= 0.42 && c.close < c.high - range * 0.32;
      const climax = avgVol > 0 && (c.volume || 0) >= avgVol * 1.65;
      if (nearHigh && (wick || (climax && Math.abs(c.close - c.open) / range <= 0.4 && c.close <= c.open))) {
        exh = {
          id: "exhaust",
          label: "إنهاك عند العرض",
          weight: climax && wick ? 24 : 18,
          detail: wick ? `فتيل علوي ${((upper / range) * 100).toFixed(0)}%` : `ذروة حجم`,
        };
        break;
      }
    }
  }
  push(exh);

  // Failed break high
  let failed: CrashFactor | null = null;
  if (candles.length >= 14) {
    const hist = candles.slice(0, -1);
    const pivots = findPivots(hist, 1, 1).filter((p) => p.kind === "high").slice(-4);
    const swingHigh = pivots.length
      ? Math.max(...pivots.map((p) => p.price))
      : Math.max(...hist.slice(-16).map((c) => c.high));
    for (const bar of candles.slice(-3)) {
      if (bar.high > swingHigh + a * 0.02 && bar.close < swingHigh) {
        const depth = ((bar.high - swingHigh) / Math.max(a, 1e-9)) * 100;
        failed = {
          id: "failed-break",
          label: "كسر وهمي للقمة",
          weight: depth >= 28 ? 28 : 22,
          detail: `صيد فوق القمة ثم إغلاق تحتها`,
        };
        break;
      }
    }
  }
  push(failed);

  // Bear div
  if (candles.length >= 16) {
    const slice = candles.slice(-16);
    const mid = Math.floor(slice.length / 2);
    const first = slice.slice(0, mid);
    const second = slice.slice(mid);
    const high1 = Math.max(...first.map((c) => c.high));
    const high2 = Math.max(...second.map((c) => c.high));
    const d1 = first.reduce((s, c) => s + (c.delta ?? 0), 0);
    const d2 = second.reduce((s, c) => s + (c.delta ?? 0), 0);
    if (high2 >= high1 && d2 < d1 && d2 <= 0) {
      push({ id: "div-bear", label: "تباعد دلتا هابط", weight: 18, detail: "قمم أعلى ودلتا أضعف" });
    }
  }

  // Distribution
  if (candles.length >= 10) {
    const last5 = candles.slice(-5);
    const periodHi = Math.max(...candles.slice(-30).map((c) => c.high));
    const closes = last5.map((c) => c.close);
    let lower = 0;
    for (let i = 1; i < closes.length; i++) if (closes[i]! < closes[i - 1]!) lower++;
    if (lower >= 3 && closes.every((c) => c >= periodHi - a * 1.4)) {
      push({ id: "distribution", label: "توزيع تحت القمة", weight: 16, detail: `${lower} إغلاقات أدنى` });
    }
  }

  // Crack down
  let crack: CrashFactor | null = null;
  if (candles.length >= 12) {
    const window = candles.slice(-36);
    const hi = Math.max(...window.map((c) => c.high));
    const lo = Math.min(...window.map((c) => c.low));
    const span = Math.max(hi - lo, 1e-9);
    const last = candles[candles.length - 1]!;
    if (last.close >= hi - span * 0.48) {
      const pivots = findPivots(candles.slice(0, -1), 1, 1);
      const lastLow = [...pivots].reverse().find((p) => p.kind === "low");
      if (lastLow && last.close < lastLow.price && last.open >= lastLow.price - a * 0.05) {
        crack = {
          id: "crack",
          label: "شرخ هبوط مبكر",
          weight: 26,
          detail: `كسر قاع محلي وما زال مرتفعاً`,
        };
      } else {
        const prior = candles.slice(-8, -1);
        const avgRange = mean(prior.map((c) => c.high - c.low));
        const range = last.high - last.low;
        if (
          last.close < last.open &&
          range >= avgRange * 1.7 &&
          last.close <= last.high - range * 0.55 &&
          last.high >= hi - a * 0.45
        ) {
          crack = {
            id: "crack-spark",
            label: "شمعة سقوط أولى",
            weight: 24,
            detail: `توسع هبوط ${(avgRange > 0 ? range / avgRange : 0).toFixed(1)}×`,
          };
        }
      }
    }
  }
  push(crack);

  if (vwap != null && vwap > 0) {
    const dist = (price - vwap) / vwap;
    if (dist >= 0.004) {
      push({
        id: "vwap-stretch",
        label: "امتداد فوق VWAP",
        weight: dist >= 0.012 ? 14 : 10,
        detail: `+${(dist * 100).toFixed(2)}% فوق VWAP`,
      });
    }
  }

  return { factors, exh, failed, crack };
}

function collectBuy(candles: FootprintCandle[], a: number, price: number, vwap: number | null | undefined) {
  const factors: CrashFactor[] = [];
  const push = (f: CrashFactor | null) => {
    if (f) factors.push(f);
  };

  if (candles.length >= 20) {
    const window = candles.slice(-40);
    const lo = Math.min(...window.map((c) => c.low));
    const dist = (price - lo) / Math.max(a, 1e-9);
    if (dist <= 1.15) {
      const touches = window.filter((c) => c.low <= lo + a * 0.15).length;
      const weight = dist <= 0.35 ? 22 : dist <= 0.7 ? 16 : 11;
      push({
        id: "extension-low",
        label: "امتداد عند القاع",
        weight: touches >= 3 ? weight + 4 : weight,
        detail: `قرب القاع · ${touches} لمسات · ${dist.toFixed(2)} ATR`,
      });
    }
  }

  let exh: CrashFactor | null = null;
  {
    const look = candles.slice(-4);
    const prior = candles.slice(-16, -4);
    const avgVol = mean(prior.map((c) => c.volume || 0));
    const lo = Math.min(...candles.slice(-30).map((c) => c.low));
    for (let i = look.length - 1; i >= 0; i--) {
      const c = look[i]!;
      const range = Math.max(c.high - c.low, 1e-9);
      const lower = Math.min(c.open, c.close) - c.low;
      const nearLow = c.low <= lo + range * 0.5;
      const wick = lower / range >= 0.42 && c.close > c.low + range * 0.32;
      const climax = avgVol > 0 && (c.volume || 0) >= avgVol * 1.65;
      if (nearLow && (wick || (climax && Math.abs(c.close - c.open) / range <= 0.4 && c.close >= c.open))) {
        exh = {
          id: "exhaust-low",
          label: "إنهاك عند الطلب",
          weight: climax && wick ? 24 : 18,
          detail: wick ? `فتيل سفلي ${((lower / range) * 100).toFixed(0)}%` : `ذروة حجم`,
        };
        break;
      }
    }
  }
  push(exh);

  let failed: CrashFactor | null = null;
  if (candles.length >= 14) {
    const hist = candles.slice(0, -1);
    const pivots = findPivots(hist, 1, 1).filter((p) => p.kind === "low").slice(-4);
    const swingLow = pivots.length
      ? Math.min(...pivots.map((p) => p.price))
      : Math.min(...hist.slice(-16).map((c) => c.low));
    for (const bar of candles.slice(-3)) {
      if (bar.low < swingLow - a * 0.02 && bar.close > swingLow) {
        const depth = ((swingLow - bar.low) / Math.max(a, 1e-9)) * 100;
        failed = {
          id: "failed-break-low",
          label: "كسر وهمي للقاع",
          weight: depth >= 28 ? 28 : 22,
          detail: `صيد تحت القاع ثم إغلاق فوقه`,
        };
        break;
      }
    }
  }
  push(failed);

  if (candles.length >= 16) {
    const slice = candles.slice(-16);
    const mid = Math.floor(slice.length / 2);
    const first = slice.slice(0, mid);
    const second = slice.slice(mid);
    const low1 = Math.min(...first.map((c) => c.low));
    const low2 = Math.min(...second.map((c) => c.low));
    const d1 = first.reduce((s, c) => s + (c.delta ?? 0), 0);
    const d2 = second.reduce((s, c) => s + (c.delta ?? 0), 0);
    if (low2 <= low1 && d2 > d1 && d2 >= 0) {
      push({ id: "div-bull", label: "تباعد دلتا صاعد", weight: 18, detail: "قيعان أدنى ودلتا أقوى" });
    }
  }

  if (candles.length >= 10) {
    const last5 = candles.slice(-5);
    const periodLo = Math.min(...candles.slice(-30).map((c) => c.low));
    const closes = last5.map((c) => c.close);
    let higher = 0;
    for (let i = 1; i < closes.length; i++) if (closes[i]! > closes[i - 1]!) higher++;
    if (higher >= 3 && closes.every((c) => c <= periodLo + a * 1.4)) {
      push({ id: "accumulation", label: "تجميع فوق القاع", weight: 16, detail: `${higher} إغلاقات أعلى` });
    }
  }

  let crack: CrashFactor | null = null;
  if (candles.length >= 12) {
    const window = candles.slice(-36);
    const hi = Math.max(...window.map((c) => c.high));
    const lo = Math.min(...window.map((c) => c.low));
    const span = Math.max(hi - lo, 1e-9);
    const last = candles[candles.length - 1]!;
    if (last.close <= lo + span * 0.48) {
      const pivots = findPivots(candles.slice(0, -1), 1, 1);
      const lastHigh = [...pivots].reverse().find((p) => p.kind === "high");
      if (lastHigh && last.close > lastHigh.price && last.open <= lastHigh.price + a * 0.05) {
        crack = {
          id: "crack-up",
          label: "شرخ صعود مبكر",
          weight: 26,
          detail: `كسر قمة محلية وما زال منخفضاً`,
        };
      } else {
        const prior = candles.slice(-8, -1);
        const avgRange = mean(prior.map((c) => c.high - c.low));
        const range = last.high - last.low;
        if (
          last.close > last.open &&
          range >= avgRange * 1.7 &&
          last.close >= last.low + range * 0.55 &&
          last.low <= lo + a * 0.45
        ) {
          crack = {
            id: "crack-spark-up",
            label: "شمعة صعود أولى",
            weight: 24,
            detail: `توسع صعود ${(avgRange > 0 ? range / avgRange : 0).toFixed(1)}×`,
          };
        }
      }
    }
  }
  push(crack);

  if (vwap != null && vwap > 0) {
    const dist = (vwap - price) / vwap;
    if (dist >= 0.004) {
      push({
        id: "vwap-stretch-down",
        label: "امتداد تحت VWAP",
        weight: dist >= 0.012 ? 14 : 10,
        detail: `−${(dist * 100).toFixed(2)}% تحت VWAP`,
      });
    }
  }

  return { factors, exh, failed, crack };
}

const SELL_ARM = ["failed-break", "exhaust", "crack", "crack-spark", "div-bear"];
const BUY_ARM = ["failed-break-low", "exhaust-low", "crack-up", "crack-spark-up", "div-bull"];

export function detectCrashCatch(input: CrashCatchInput): CrashCatchState {
  const armAt = input.armAt ?? 58;
  const candles = input.candles.filter((c) => Number.isFinite(c.close));
  if (candles.length < 16) return { ...IDLE_CRASH_CATCH };

  const price = input.price ?? candles[candles.length - 1]!.close;
  const a = atr(candles);
  const last = candles[candles.length - 1]!;
  const periodHi = Math.max(...candles.slice(-40).map((c) => c.high));
  const periodLo = Math.min(...candles.slice(-40).map((c) => c.low));

  const sell = collectSell(candles, a, price, input.vwap);
  const buy = collectBuy(candles, a, price, input.vwap);
  const dumpRisk = score(sell.factors);
  const rocketRisk = score(buy.factors);

  const sellPhase = phaseOf(dumpRisk, Boolean(sell.crack), Boolean(sell.exh), Boolean(sell.failed));
  const buyPhase = phaseOf(rocketRisk, Boolean(buy.crack), Boolean(buy.exh), Boolean(buy.failed));
  const sellArmed =
    dumpRisk >= armAt &&
    (sellPhase === "armed" || sellPhase === "cracking") &&
    sell.factors.some((f) => SELL_ARM.includes(f.id));
  const buyArmed =
    rocketRisk >= armAt &&
    (buyPhase === "armed" || buyPhase === "cracking") &&
    buy.factors.some((f) => BUY_ARM.includes(f.id));

  let side: CrashSide = "none";
  if (sellArmed && !buyArmed) side = "sell";
  else if (buyArmed && !sellArmed) side = "buy";
  else if (sellArmed && buyArmed) side = dumpRisk >= rocketRisk ? "sell" : "buy";
  else if (dumpRisk >= 32 || rocketRisk >= 32) side = dumpRisk >= rocketRisk ? "sell" : "buy";

  const factors = side === "buy" ? buy.factors : side === "sell" ? sell.factors : [];
  const risk = side === "buy" ? rocketRisk : side === "sell" ? dumpRisk : Math.max(dumpRisk, rocketRisk);
  const armed = (side === "sell" && sellArmed) || (side === "buy" && buyArmed);
  const phase =
    side === "buy" ? (buyArmed ? "armed" : buyPhase) : side === "sell" ? (sellArmed ? "armed" : sellPhase) : "idle";
  const crack = side === "buy" ? buy.crack : sell.crack;

  const reasons = [...factors].sort((a, b) => b.weight - a.weight).slice(0, 4).map((f) => f.label);

  let summary: string;
  if (armed && side === "sell") {
    summary = crack
      ? "شرخ هبوط عند القمة — انهيار عمودي محتمل الآن"
      : "تجهيز سقوط مسلّح — راقب كسر القاع المحلي";
  } else if (armed && side === "buy") {
    summary = crack
      ? "شرخ صعود عند القاع — انطلاق عمودي محتمل الآن"
      : "تجهيز صعود مسلّح — راقب كسر القمة المحلية";
  } else if (phase === "exhausting") {
    summary = side === "buy" ? "إنهاك عند القاع — اقترب من الصعود العمودي" : "إنهاك عند القمة — اقترب من السقوط";
  } else if (phase === "extended") {
    summary = side === "buy" ? "امتداد عند القاع" : "امتداد عند القمة";
  } else {
    summary = "لا تجهيز سقوط أو صعود عمودي واضح";
  }

  const label = armed
    ? side === "buy"
      ? `خطر صعود ${risk}%`
      : `خطر سقوط ${risk}%`
    : phase === "cracking"
      ? side === "buy"
        ? `شرخ صعود ${risk}%`
        : `شرخ هبوط ${risk}%`
      : phase === "exhausting"
        ? `إنهاك ${risk}%`
        : phase === "extended"
          ? `امتداد ${risk}%`
          : `آمن ${Math.max(dumpRisk, rocketRisk)}%`;

  const showZones = armed || phase === "cracking" || phase === "exhausting";
  const entryZone = showZones
    ? side === "buy"
      ? { from: periodLo, to: Math.max(last.close, last.open) }
      : { from: Math.min(last.close, last.open), to: periodHi }
    : null;
  const invalidation =
    armed || phase === "cracking"
      ? side === "buy"
        ? periodLo - a * 0.25
        : periodHi + a * 0.25
      : null;
  // Risk:reward 1:2 from entry mid → invalidation → target.
  let dumpTarget: number | null = null;
  if (entryZone && invalidation != null && side !== "none") {
    const entry = (entryZone.from + entryZone.to) / 2;
    const riskDist = Math.abs(entry - invalidation);
    if (riskDist > 0) {
      dumpTarget = side === "buy" ? entry + riskDist * 2 : entry - riskDist * 2;
    }
  }

  return {
    risk,
    dumpRisk,
    rocketRisk,
    side,
    phase,
    armed,
    label,
    summary,
    factors: factors.sort((a, b) => b.weight - a.weight).slice(0, 6),
    entryZone,
    invalidation,
    dumpTarget,
    reasons: reasons.length ? reasons : ["لا عوامل"],
  };
}
