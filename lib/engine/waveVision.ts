// ============================================================
// WAVE VISION — bias + pulse + recent catchable wave signals
// Adapted for FootprintCandle (order-flow terminal).
// ============================================================

import type { FootprintCandle } from "@/lib/types/market";
import { findPivots } from "@/lib/engine/pivots";

export type WaveBias = "bullish" | "bearish" | "range";
export type WavePeriod = 20 | 40 | 60;

export interface WaveSignalMark {
  side: "buy" | "sell";
  index: number;
  price: number;
  reason: string;
  confluence: number;
  aggression: number;
  tag: string;
}

export interface WaveVisionState {
  bias: WaveBias;
  biasScore: number;
  phase: "idle" | "coiling" | "impulse" | "exhaust";
  pulse: number;
  confidence: number;
  summary: string;
  signals: WaveSignalMark[];
  /** Latest actionable mark within lookback. */
  fresh: WaveSignalMark | null;
}

export const IDLE_WAVE_VISION: WaveVisionState = {
  bias: "range",
  biasScore: 0,
  phase: "idle",
  pulse: 0,
  confidence: 0,
  summary: "بناء رؤية الموجة…",
  signals: [],
  fresh: null,
};

function ema(values: number[], period: number): number[] {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]!];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i]! * k + out[i - 1]! * (1 - k));
  }
  return out;
}

function rsi(closes: number[], period = 14): number[] {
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

function atrSeries(candles: FootprintCandle[], period = 14): number[] {
  const out: number[] = Array(candles.length).fill(0);
  if (candles.length < 2) return out;
  const trs: number[] = [candles[0]!.high - candles[0]!.low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]!;
    const p = candles[i - 1]!;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let sum = 0;
  for (let i = 0; i < trs.length; i++) {
    sum += trs[i]!;
    if (i < period) out[i] = sum / (i + 1);
    else {
      out[i] = (out[i - 1]! * (period - 1) + trs[i]!) / period;
    }
  }
  return out;
}

export function analyzeWaveVision(
  candlesIn: FootprintCandle[],
  opts: { period?: WavePeriod; price?: number | null } = {},
): WaveVisionState {
  const candles = candlesIn.filter((c) => Number.isFinite(c.close));
  if (candles.length < 24) return { ...IDLE_WAVE_VISION };

  const period = opts.period ?? 40;
  const closes = candles.map((c) => c.close);
  const emaFast = ema(closes, 8);
  const emaSlow = ema(closes, 21);
  const rsiArr = rsi(closes, 14);
  const atrArr = atrSeries(candles, 14);
  const i = candles.length - 1;
  const fast = emaFast[i]!;
  const slow = emaSlow[i]!;
  const r = rsiArr[i]!;
  const a = Math.max(atrArr[i]!, candles[i]!.close * 0.001);
  const slope =
    (emaFast[i]! - emaFast[Math.max(0, i - 8)]!) /
    Math.max(1e-9, Math.abs(emaFast[Math.max(0, i - 8)]!));

  let bias: WaveBias = "range";
  if (fast > slow && slope > 0.0012) bias = "bullish";
  else if (fast < slow && slope < -0.0012) bias = "bearish";

  const trendStrength = Math.min(
    100,
    Math.abs(slope) * 9000 + Math.abs(fast - slow) / a * 20,
  );
  const biasScore = Math.round(
    Math.min(97, 30 + trendStrength * 0.5 + (Math.abs(r - 50) / 50) * 20),
  );
  const last = candles[i]!;
  const volSpike =
    last.volume /
    Math.max(1, candles.slice(-20).reduce((s, c) => s + c.volume, 0) / 20);
  const pulse = Math.round(
    Math.min(100, Math.abs(slope) * 13000 + (volSpike - 1) * 28 + Math.abs(r - 50) * 0.7),
  );
  const confidence = Math.round(Math.min(97, 40 + biasScore * 0.4 + pulse * 0.15));

  let phase: WaveVisionState["phase"] = "idle";
  if (pulse >= 70 && bias !== "range") phase = "impulse";
  else if (r >= 72 || r <= 28) phase = "exhaust";
  else if (volSpike < 0.85 && Math.abs(slope) < 0.001) phase = "coiling";
  else if (bias !== "range") phase = "impulse";

  const pivots = findPivots(candles, 2, 2);
  const lows = pivots.filter((p) => p.kind === "low");
  const highs = pivots.filter((p) => p.kind === "high");
  const signals: WaveSignalMark[] = [];
  const look = Math.min(candles.length - 1, Math.max(period, 28));

  for (let n = candles.length - look; n < candles.length; n++) {
    if (n < 8) continue;
    const c0 = candles[n]!;
    const c1 = candles[n - 1]!;
    const curFast = emaFast[n]!;
    const curSlow = emaSlow[n]!;
    const prevFast = emaFast[n - 1]!;
    const prevSlow = emaSlow[n - 1]!;
    const curRsi = rsiArr[n]!;
    const prevRsi = rsiArr[n - 1]!;
    const curAtr = Math.max(atrArr[n]!, c0.close * 0.001);
    const lastLow = [...lows].reverse().find((s) => s.index < n && n - s.index <= 10);
    const lastHigh = [...highs].reverse().find((s) => s.index < n && n - s.index <= 10);
    const volRatio =
      c0.volume /
      Math.max(
        1,
        candles.slice(Math.max(0, n - 20), n).reduce((s, c) => s + c.volume, 0) / Math.min(20, n),
      );

    const bullEngulf =
      c0.close > c0.open &&
      c1.close < c1.open &&
      c0.close >= c1.open &&
      c0.open <= c1.close;
    const bearEngulf =
      c0.close < c0.open &&
      c1.close > c1.open &&
      c0.close <= c1.open &&
      c0.open >= c1.close;

    // EMA cross
    if (prevFast <= prevSlow && curFast > curSlow && curRsi > 30 && curRsi < 68) {
      signals.push({
        side: "buy",
        index: n,
        price: c0.close,
        reason: "تقاطع EMA صاعد",
        confluence: Math.round(Math.min(99, 52 + (lastLow ? 12 : 0) + (volRatio > 1.1 ? 10 : 3))),
        aggression: Math.round(Math.min(99, 55 + (volRatio - 1) * 25 + Math.max(0, curRsi - 40))),
        tag: "EMA↑",
      });
    }
    if (prevFast >= prevSlow && curFast < curSlow && curRsi < 70 && curRsi > 32) {
      signals.push({
        side: "sell",
        index: n,
        price: c0.close,
        reason: "تقاطع EMA هابط",
        confluence: Math.round(Math.min(99, 52 + (lastHigh ? 12 : 0) + (volRatio > 1.1 ? 10 : 3))),
        aggression: Math.round(Math.min(99, 55 + (volRatio - 1) * 25 + Math.max(0, 60 - curRsi))),
        tag: "EMA↓",
      });
    }

    // BOS
    if (lastHigh && c0.close > lastHigh.price && c0.close > c0.open && curFast > curSlow && volRatio > 1.05) {
      signals.push({
        side: "buy",
        index: n,
        price: c0.close,
        reason: "كسر هيكل صاعد",
        confluence: Math.round(Math.min(99, 60 + (volRatio > 1.2 ? 12 : 5))),
        aggression: Math.round(Math.min(99, 65 + (c0.close - lastHigh.price) / curAtr * 12)),
        tag: "BOS↑",
      });
    }
    if (lastLow && c0.close < lastLow.price && c0.close < c0.open && curFast < curSlow && volRatio > 1.05) {
      signals.push({
        side: "sell",
        index: n,
        price: c0.close,
        reason: "كسر هيكل هابط",
        confluence: Math.round(Math.min(99, 60 + (volRatio > 1.2 ? 12 : 5))),
        aggression: Math.round(Math.min(99, 65 + (lastLow.price - c0.close) / curAtr * 12)),
        tag: "BOS↓",
      });
    }

    // RSI snap
    if (prevRsi < 32 && curRsi > prevRsi + 2 && c0.close > c0.open) {
      signals.push({
        side: "buy",
        index: n,
        price: c0.close,
        reason: "ارتداد RSI من تشبع بيع",
        confluence: 62,
        aggression: Math.round(Math.min(95, 70 + (32 - prevRsi))),
        tag: "RSI↑",
      });
    }
    if (prevRsi > 68 && curRsi < prevRsi - 2 && c0.close < c0.open) {
      signals.push({
        side: "sell",
        index: n,
        price: c0.close,
        reason: "ارتداد RSI من تشبع شراء",
        confluence: 62,
        aggression: Math.round(Math.min(95, 70 + (prevRsi - 68))),
        tag: "RSI↓",
      });
    }

    // Engulf
    if (bullEngulf && bias !== "bearish") {
      signals.push({
        side: "buy",
        index: n,
        price: c0.close,
        reason: "ابتلاع صاعد",
        confluence: 58,
        aggression: Math.round(Math.min(92, 60 + volRatio * 15)),
        tag: "ENG↑",
      });
    }
    if (bearEngulf && bias !== "bullish") {
      signals.push({
        side: "sell",
        index: n,
        price: c0.close,
        reason: "ابتلاع هابط",
        confluence: 58,
        aggression: Math.round(Math.min(92, 60 + volRatio * 15)),
        tag: "ENG↓",
      });
    }
  }

  // Keep strongest unique marks (dedupe by tag so adjacent bars don't repeat BOS↑ / RSI↓ twice)
  const sorted = [...signals].sort(
    (a, b) => b.confluence * 0.55 + b.aggression * 0.45 - (a.confluence * 0.55 + a.aggression * 0.45),
  );
  const seenTag = new Set<string>();
  const ranked: WaveSignalMark[] = [];
  for (const s of sorted) {
    if (seenTag.has(s.tag)) continue;
    seenTag.add(s.tag);
    ranked.push(s);
    if (ranked.length >= 12) break;
  }

  const fresh =
    ranked
      .filter((s) => i - s.index <= 10 && s.confluence >= 55)
      .sort(
        (a, b) =>
          b.confluence * 0.55 + b.aggression * 0.45 - (a.confluence * 0.55 + a.aggression * 0.45),
      )[0] ?? null;

  const biasAr = bias === "bullish" ? "صاعد" : bias === "bearish" ? "هابط" : "عرضي";
  const summary = fresh
    ? `إشارة ${fresh.side === "buy" ? "شراء" : "بيع"} · ${fresh.reason} · توافق ${fresh.confluence}%`
    : `انحياز ${biasAr} · نبض ${pulse} · ثقة ${confidence}%`;

  return {
    bias,
    biasScore,
    phase,
    pulse,
    confidence,
    summary,
    signals: ranked,
    fresh,
  };
}
