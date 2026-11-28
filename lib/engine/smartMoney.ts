// ============================================================
// SMART MONEY PLAYBOOK — 5-phase liquidity sweep strategy
// 1) Trend filter (EMA50 / EMA200)
// 2) Liquidity pool (equal swings)
// 3) Liquidity sweep / stop hunt
// 4) Momentum divergence (RSI)
// 5) Market structure shift + entry (MSS, FVG/OB, SL/TP 1:2+)
// ============================================================

import type { FootprintCandle } from "@/lib/types/market";
import { findPivots, type Pivot } from "@/lib/engine/pivots";

export type SmartPhase =
  | "trend"
  | "pool"
  | "sweep"
  | "divergence"
  | "entry"
  | "idle";

export type SmartSide = "buy" | "sell" | "none";

export interface SmartStage {
  id: SmartPhase;
  label: string;
  done: boolean;
  active: boolean;
  detail: string;
}

export interface SmartMoneyState {
  side: SmartSide;
  phase: SmartPhase;
  readiness: number;
  armed: boolean;
  label: string;
  summary: string;
  stages: SmartStage[];
  /** Trend: EMA50 / EMA200 */
  ema50: number | null;
  ema200: number | null;
  trendAligned: boolean;
  /** Liquidity pool level (equal lows/highs). */
  poolLevel: number | null;
  /** Extreme of the sweep wick. */
  sweepExtreme: number | null;
  /** Last short-term structure break level (MSS). */
  mssLevel: number | null;
  /** Suggested entry zone (retest / FVG / OB). */
  entryZone: { from: number; to: number } | null;
  invalidation: number | null;
  /** Primary take-profit (buy-side / sell-side liquidity). */
  takeProfit: number | null;
  /** Optional runner target along trend. */
  takeProfit2: number | null;
  reasons: string[];
}

export const IDLE_SMART_MONEY: SmartMoneyState = {
  side: "none",
  phase: "idle",
  readiness: 0,
  armed: false,
  label: "بانتظار الاتجاه",
  summary: "فلتر الاتجاه أولاً — لا إعداد سيولة بعد",
  stages: defaultStages(),
  ema50: null,
  ema200: null,
  trendAligned: false,
  poolLevel: null,
  sweepExtreme: null,
  mssLevel: null,
  entryZone: null,
  invalidation: null,
  takeProfit: null,
  takeProfit2: null,
  reasons: ["Building…"],
};

export interface SmartMoneyInput {
  candles: FootprintCandle[];
  price?: number | null;
  /** Arm threshold 0–100. */
  armAt?: number;
  /** Optional pivot PP bias (from HLC fib bands) to confirm EMA trend. */
  pivotBias?: "buy" | "sell";
}

function defaultStages(): SmartStage[] {
  return [
    { id: "trend", label: "1 · الاتجاه", done: false, active: true, detail: "EMA50 / EMA200" },
    { id: "pool", label: "2 · بركة السيولة", done: false, active: false, detail: "Equal swings" },
    { id: "sweep", label: "3 · كنس السيولة", done: false, active: false, detail: "Stop hunt" },
    { id: "divergence", label: "4 · الدايفيرجنس", done: false, active: false, detail: "RSI HL/LH" },
    { id: "entry", label: "5 · MSS والدخول", done: false, active: false, detail: "Retest / FVG" },
  ];
}

function ema(values: number[], period: number): number[] {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]!];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i]! * k + out[i - 1]! * (1 - k));
  }
  return out;
}

function rsiSeries(closes: number[], period = 14): number[] {
  const out: number[] = Array(closes.length).fill(50);
  if (closes.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d >= 0) avgGain += d;
    else avgLoss -= d;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    const gain = d > 0 ? d : 0;
    const loss = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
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

/** Equal lows / highs within tolerance (pool). */
function findEqualPool(
  pivots: Pivot[],
  kind: "low" | "high",
  tol: number,
): { level: number; pivots: Pivot[] } | null {
  const list = pivots.filter((p) => p.kind === kind).slice(-8);
  if (list.length < 2) return null;
  for (let i = list.length - 1; i >= 1; i--) {
    for (let j = i - 1; j >= 0; j--) {
      const a = list[i]!;
      const b = list[j]!;
      if (Math.abs(a.price - b.price) <= tol) {
        return { level: (a.price + b.price) / 2, pivots: [b, a] };
      }
    }
  }
  // Fallback: most recent swing of that kind as liquidity magnet
  const last = list[list.length - 1]!;
  return { level: last.price, pivots: [last] };
}

interface SweepHit {
  extreme: number;
  reclaimIndex: number;
  poolLevel: number;
}

function detectBuySweep(
  candles: FootprintCandle[],
  poolLevel: number,
  a: number,
): SweepHit | null {
  const look = candles.slice(-16);
  if (look.length < 4) return null;
  for (let i = look.length - 1; i >= 2; i--) {
    const c = look[i]!;
    const swept = c.low < poolLevel - a * 0.05;
    const reclaim = c.close > poolLevel || c.close > c.open;
    const strong = c.high - c.low >= a * 0.7;
    if (swept && reclaim && (strong || c.close > poolLevel)) {
      return { extreme: c.low, reclaimIndex: candles.length - look.length + i, poolLevel };
    }
  }
  return null;
}

function detectSellSweep(
  candles: FootprintCandle[],
  poolLevel: number,
  a: number,
): SweepHit | null {
  const look = candles.slice(-16);
  if (look.length < 4) return null;
  for (let i = look.length - 1; i >= 2; i--) {
    const c = look[i]!;
    const swept = c.high > poolLevel + a * 0.05;
    const reclaim = c.close < poolLevel || c.close < c.open;
    const strong = c.high - c.low >= a * 0.7;
    if (swept && reclaim && (strong || c.close < poolLevel)) {
      return { extreme: c.high, reclaimIndex: candles.length - look.length + i, poolLevel };
    }
  }
  return null;
}

function bullishRsiDivergence(
  candles: FootprintCandle[],
  rsi: number[],
  sweepExtreme: number,
): boolean {
  const pivots = findPivots(candles, 2, 2).filter((p) => p.kind === "low");
  if (pivots.length < 2) return false;
  const last = pivots[pivots.length - 1]!;
  const prev = pivots[pivots.length - 2]!;
  // Price lower low (near sweep), RSI higher low
  const priceLL = last.price <= prev.price || last.price <= sweepExtreme + (prev.price - sweepExtreme) * 0.2;
  const rsiHL = rsi[last.index]! > rsi[prev.index]! + 0.5;
  return priceLL && rsiHL && last.price <= sweepExtreme * 1.002;
}

function bearishRsiDivergence(
  candles: FootprintCandle[],
  rsi: number[],
  sweepExtreme: number,
): boolean {
  const pivots = findPivots(candles, 2, 2).filter((p) => p.kind === "high");
  if (pivots.length < 2) return false;
  const last = pivots[pivots.length - 1]!;
  const prev = pivots[pivots.length - 2]!;
  const priceHH = last.price >= prev.price || last.price >= sweepExtreme - (sweepExtreme - prev.price) * 0.2;
  const rsiLH = rsi[last.index]! < rsi[prev.index]! - 0.5;
  return priceHH && rsiLH && last.price >= sweepExtreme * 0.998;
}

/** Short-term MSS: close breaks last opposing swing after sweep. */
function detectBuyMss(
  candles: FootprintCandle[],
  afterIndex: number,
): { level: number; index: number } | null {
  const pivots = findPivots(candles, 1, 1).filter((p) => p.kind === "high" && p.index >= afterIndex - 8);
  if (!pivots.length) return null;
  const level = Math.min(...pivots.slice(-3).map((p) => p.price));
  for (let i = Math.max(afterIndex, candles.length - 10); i < candles.length; i++) {
    if (candles[i]!.close > level) return { level, index: i };
  }
  return null;
}

function detectSellMss(
  candles: FootprintCandle[],
  afterIndex: number,
): { level: number; index: number } | null {
  const pivots = findPivots(candles, 1, 1).filter((p) => p.kind === "low" && p.index >= afterIndex - 8);
  if (!pivots.length) return null;
  const level = Math.max(...pivots.slice(-3).map((p) => p.price));
  for (let i = Math.max(afterIndex, candles.length - 10); i < candles.length; i++) {
    if (candles[i]!.close < level) return { level, index: i };
  }
  return null;
}

function findBullishFvg(candles: FootprintCandle[], from: number): { from: number; to: number } | null {
  for (let i = candles.length - 1; i >= Math.max(2, from); i--) {
    const left = candles[i - 2]!;
    const right = candles[i]!;
    if (right.low > left.high) {
      return { from: left.high, to: right.low };
    }
  }
  return null;
}

function findBearishFvg(candles: FootprintCandle[], from: number): { from: number; to: number } | null {
  for (let i = candles.length - 1; i >= Math.max(2, from); i--) {
    const left = candles[i - 2]!;
    const right = candles[i]!;
    if (right.high < left.low) {
      return { from: right.high, to: left.low };
    }
  }
  return null;
}

function findBullishOb(candles: FootprintCandle[], mssIndex: number): { from: number; to: number } | null {
  for (let i = mssIndex - 1; i >= Math.max(0, mssIndex - 8); i--) {
    const c = candles[i]!;
    if (c.close < c.open) return { from: c.low, to: c.high };
  }
  return null;
}

function findBearishOb(candles: FootprintCandle[], mssIndex: number): { from: number; to: number } | null {
  for (let i = mssIndex - 1; i >= Math.max(0, mssIndex - 8); i--) {
    const c = candles[i]!;
    if (c.close > c.open) return { from: c.low, to: c.high };
  }
  return null;
}

function nearestBuyLiquidity(pivots: Pivot[], price: number): number | null {
  const highs = pivots.filter((p) => p.kind === "high" && p.price > price).sort((a, b) => a.price - b.price);
  return highs[0]?.price ?? null;
}

function nearestSellLiquidity(pivots: Pivot[], price: number): number | null {
  const lows = pivots.filter((p) => p.kind === "low" && p.price < price).sort((a, b) => b.price - a.price);
  return lows[0]?.price ?? null;
}

function markStages(
  doneThrough: SmartPhase | "none",
  details: Partial<Record<SmartPhase, string>>,
): SmartStage[] {
  const order: SmartPhase[] = ["trend", "pool", "sweep", "divergence", "entry"];
  const doneIdx = doneThrough === "none" ? -1 : order.indexOf(doneThrough);
  return order.map((id, i) => ({
    id,
    label: defaultStages()[i]!.label,
    done: i <= doneIdx,
    active: i === doneIdx + 1 || (doneIdx === order.length - 1 && i === doneIdx),
    detail: details[id] ?? defaultStages()[i]!.detail,
  }));
}

export function detectSmartMoney(input: SmartMoneyInput): SmartMoneyState {
  const armAt = input.armAt ?? 72;
  const candles = input.candles.filter((c) => Number.isFinite(c.close));
  if (candles.length < 60) {
    return {
      ...IDLE_SMART_MONEY,
      summary: `تسخين الهيكل… ${candles.length}/60 شمعة`,
      reasons: ["Warming up structure"],
    };
  }

  const closes = candles.map((c) => c.close);
  const price = input.price ?? closes[closes.length - 1]!;
  const a = atr(candles);
  const ema50Arr = ema(closes, 50);
  const ema200Arr = ema(closes, Math.min(200, Math.max(55, Math.floor(closes.length * 0.6))));
  const ema50 = ema50Arr[ema50Arr.length - 1]!;
  const ema200 = ema200Arr[ema200Arr.length - 1]!;
  const rsi = rsiSeries(closes, 14);
  const pivots = findPivots(candles, 2, 2);

  const emaBull = price > ema50 && ema50 > ema200;
  const emaBear = price < ema50 && ema50 < ema200;
  // Pivot PP bands can unlock a soft trend when EMA is flat but price is past R/S 0.386
  const pivotBull = input.pivotBias === "buy";
  const pivotBear = input.pivotBias === "sell";
  const bullTrend = emaBull || (pivotBull && price > ema50);
  const bearTrend = emaBear || (pivotBear && price < ema50);

  if (!bullTrend && !bearTrend) {
    return {
      ...IDLE_SMART_MONEY,
      phase: "trend",
      ema50,
      ema200,
      trendAligned: false,
      label: "خارج الاتجاه",
      summary:
        "لا اتجاه واضح من EMA50/200 أو محاور PP (R/S 0.386) — لا شراء ولا بيع من اللعب الذكي",
      stages: markStages("none", {
        trend: `EMA50 ${ema50.toFixed(2)} · EMA200 ${ema200.toFixed(2)} · PP filter`,
      }),
      reasons: ["Trend filter blocked"],
    };
  }

  const side: SmartSide = bullTrend && !bearTrend ? "buy" : bearTrend && !bullTrend ? "sell" : emaBull || pivotBull ? "buy" : "sell";
  const reasons: string[] = [];
  if (emaBull || emaBear) reasons.push(emaBull ? "EMA صاعد" : "EMA هابط");
  if (pivotBull || pivotBear) reasons.push(pivotBull ? "PP صاعد" : "PP هابط");
  const pool =
    side === "buy"
      ? findEqualPool(pivots, "low", a * 0.35)
      : findEqualPool(pivots, "high", a * 0.35);

  if (!pool) {
    return {
      ...IDLE_SMART_MONEY,
      side,
      phase: "pool",
      readiness: 18,
      ema50,
      ema200,
      trendAligned: true,
      label: side === "buy" ? "صاعد · بانتظار السيولة" : "هابط · بانتظار السيولة",
      summary: "الاتجاه واضح — راقب Equal Lows/Highs كبركة سيولة",
      stages: markStages("trend", {
        trend: side === "buy" ? "سعر فوق المتوسطين · 50 فوق 200" : "سعر تحت المتوسطين · 50 تحت 200",
        pool: "لا قيعان/قمم متساوية قريبة بعد",
      }),
      reasons: ["Waiting for liquidity pool"],
    };
  }

  reasons.push(side === "buy" ? `بركة قيعان ~${pool.level.toFixed(2)}` : `بركة قمم ~${pool.level.toFixed(2)}`);

  const sweep =
    side === "buy" ? detectBuySweep(candles, pool.level, a) : detectSellSweep(candles, pool.level, a);

  if (!sweep) {
    const near =
      side === "buy"
        ? price <= pool.level + a * 1.2
        : price >= pool.level - a * 1.2;
    return {
      ...IDLE_SMART_MONEY,
      side,
      phase: "pool",
      readiness: near ? 32 : 24,
      ema50,
      ema200,
      trendAligned: true,
      poolLevel: pool.level,
      label: near ? "قرب بركة السيولة" : "بركة محددة",
      summary: near
        ? "السعر قرب السيولة — انتظر الكنس ولا تدخل لمجرد الوصول"
        : "بركة سيولة محددة — انتظر وصول السعر ثم الكنس",
      stages: markStages("pool", {
        trend: "فلتر الاتجاه ✓",
        pool: `مستوى ${pool.level.toFixed(2)}`,
        sweep: "بانتظار شمعة الكنس",
      }),
      reasons,
    };
  }

  reasons.push(`كنس عند ${sweep.extreme.toFixed(2)}`);

  const divOk =
    side === "buy"
      ? bullishRsiDivergence(candles, rsi, sweep.extreme)
      : bearishRsiDivergence(candles, rsi, sweep.extreme);

  if (!divOk) {
    return {
      ...IDLE_SMART_MONEY,
      side,
      phase: "sweep",
      readiness: 48,
      ema50,
      ema200,
      trendAligned: true,
      poolLevel: pool.level,
      sweepExtreme: sweep.extreme,
      label: "كنس تم · بانتظار الدايفيرجنس",
      summary:
        side === "buy"
          ? "كنس تحت القاع ثم ارتداد — راقب RSI Higher Low"
          : "كنس فوق القمة ثم رفض — راقب RSI Lower High",
      stages: markStages("sweep", {
        trend: "فلتر الاتجاه ✓",
        pool: `سيولة ${pool.level.toFixed(2)}`,
        sweep: `extreme ${sweep.extreme.toFixed(2)}`,
        divergence: "بانتظار تباعد RSI",
      }),
      reasons,
    };
  }

  reasons.push(side === "buy" ? "دايفيرجنس RSI إيجابي" : "دايفيرجنس RSI سلبي");

  const mss =
    side === "buy" ? detectBuyMss(candles, sweep.reclaimIndex) : detectSellMss(candles, sweep.reclaimIndex);

  if (!mss) {
    return {
      ...IDLE_SMART_MONEY,
      side,
      phase: "divergence",
      readiness: 62,
      ema50,
      ema200,
      trendAligned: true,
      poolLevel: pool.level,
      sweepExtreme: sweep.extreme,
      label: "دايفيرجنس ✓ · بانتظار MSS",
      summary: "الزخم يؤكد الفخ — انتظر كسر هيكل قصير (MSS) ثم إعادة الاختبار",
      stages: markStages("divergence", {
        trend: "فلتر الاتجاه ✓",
        pool: `سيولة ${pool.level.toFixed(2)}`,
        sweep: `كنس ${sweep.extreme.toFixed(2)}`,
        divergence: "RSI متباعد ✓",
        entry: "بانتظار تغير الهيكل",
      }),
      reasons,
    };
  }

  reasons.push(`MSS @ ${mss.level.toFixed(2)}`);

  const fvg =
    side === "buy" ? findBullishFvg(candles, sweep.reclaimIndex) : findBearishFvg(candles, sweep.reclaimIndex);
  const ob =
    side === "buy" ? findBullishOb(candles, mss.index) : findBearishOb(candles, mss.index);

  let entryZone: { from: number; to: number } | null = fvg ?? ob;
  if (!entryZone) {
    // Break-and-retest band around MSS
    entryZone =
      side === "buy"
        ? { from: mss.level - a * 0.15, to: mss.level + a * 0.35 }
        : { from: mss.level - a * 0.35, to: mss.level + a * 0.15 };
  }

  const invalidation =
    side === "buy" ? sweep.extreme - a * 0.05 : sweep.extreme + a * 0.05;

  const entryMid = (entryZone.from + entryZone.to) / 2;
  const risk = Math.abs(entryMid - invalidation);
  let takeProfit =
    side === "buy" ? nearestBuyLiquidity(pivots, price) : nearestSellLiquidity(pivots, price);
  // Enforce minimum 1:2 RR vs invalidation
  if (risk > 0) {
    const minTp = side === "buy" ? entryMid + risk * 2 : entryMid - risk * 2;
    if (takeProfit == null) takeProfit = minTp;
    else if (side === "buy" && takeProfit < minTp) takeProfit = minTp;
    else if (side === "sell" && takeProfit > minTp) takeProfit = minTp;
  }
  const takeProfit2 =
    side === "buy"
      ? Math.max(takeProfit ?? entryMid, ema50 + a)
      : Math.min(takeProfit ?? entryMid, ema50 - a);

  const inZone =
    side === "buy"
      ? price >= entryZone.from - a * 0.1 && price <= entryZone.to + a * 0.4
      : price <= entryZone.to + a * 0.1 && price >= entryZone.from - a * 0.4;

  const readiness = Math.min(100, 78 + (inZone ? 12 : 0) + (fvg ? 6 : 0));
  const armed = readiness >= armAt;

  const stages = markStages("entry", {
    trend: side === "buy" ? "صاعد EMA ✓" : "هابط EMA ✓",
    pool: `سيولة ${pool.level.toFixed(2)}`,
    sweep: `كنس ${sweep.extreme.toFixed(2)}`,
    divergence: "RSI ✓",
    entry: fvg ? "FVG / إعادة اختبار" : ob ? "Order Block" : "Break & Retest",
  });

  return {
    side,
    phase: "entry",
    readiness,
    armed,
    label: armed
      ? side === "buy"
        ? `دخول شراء ${readiness}%`
        : `دخول بيع ${readiness}%`
      : `MSS ✓ · تجهيز دخول`,
    summary: armed
      ? side === "buy"
        ? "كنس + دايفيرجنس + MSS — اشترِ عند إعادة الاختبار؛ الوقف تحت الكنس؛ الهدف سيولة علوية (1:2+)"
        : "كنس + دايفيرجنس + MSS — بع عند إعادة الاختبار؛ الوقف فوق الكنس؛ الهدف سيولة سفلية (1:2+)"
      : "الهيكل تغيّر — انتظر إعادة اختبار منطقة الكسر / FVG",
    stages,
    ema50,
    ema200,
    trendAligned: true,
    poolLevel: pool.level,
    sweepExtreme: sweep.extreme,
    mssLevel: mss.level,
    entryZone,
    invalidation,
    takeProfit,
    takeProfit2,
    reasons,
  };
}
