// ============================================================
// HTF BIAS — resample LTF candles into higher frames for confirm
// ============================================================

import type { FootprintCandle, Timeframe } from "@/lib/types/market";
import { TIMEFRAME_MS } from "@/lib/engine/orderFlowEngine";

const AR_LEAN: Record<string, string> = { buy: "صعود", sell: "هبوط", wait: "انتظار" };

export type HtfLean = "buy" | "sell" | "wait";

export interface HtfBiasState {
  tf15: HtfLean;
  tf1h: HtfLean;
  tf1d: HtfLean;
  /** Combined confirm lean; wait if frames disagree. */
  confirm: HtfLean;
  aligned: boolean;
  summary: string;
}

function bucketMs(tf: Timeframe): number {
  return TIMEFRAME_MS[tf] ?? 300_000;
}

/** Aggregate footprint candles into OHLC of a higher timeframe. */
export function resampleCandles(candles: FootprintCandle[], tf: Timeframe): FootprintCandle[] {
  const ms = bucketMs(tf);
  if (!candles.length) return [];
  const map = new Map<number, FootprintCandle>();
  for (const c of candles) {
    if (!Number.isFinite(c.close)) continue;
    const openTime = Math.floor(c.openTime / ms) * ms;
    const prev = map.get(openTime);
    if (!prev) {
      map.set(openTime, {
        ...c,
        openTime,
        closeTime: openTime + ms,
        complete: true,
      });
      continue;
    }
    prev.high = Math.max(prev.high, c.high);
    prev.low = Math.min(prev.low, c.low);
    prev.close = c.close;
    prev.volume += c.volume;
    prev.delta += c.delta;
    prev.cumulativeDelta = c.cumulativeDelta;
    prev.tradeCount += c.tradeCount;
    prev.closeTime = openTime + ms;
  }
  return [...map.values()].sort((a, b) => a.openTime - b.openTime);
}

function leanFromCloses(closes: number[]): HtfLean {
  if (closes.length < 8) return "wait";
  const n = closes.length;
  const last = closes[n - 1]!;
  const ema = (period: number) => {
    if (closes.length < period) return null;
    const k = 2 / (period + 1);
    let v = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < closes.length; i++) v = closes[i]! * k + v * (1 - k);
    return v;
  };
  const e9 = ema(9);
  const e21 = ema(21);
  if (e9 == null || e21 == null) return "wait";
  const slope = last - closes[n - 6]!;
  if (last > e9 && e9 > e21 && slope > 0) return "buy";
  if (last < e9 && e9 < e21 && slope < 0) return "sell";
  return "wait";
}

export function calcHtfBias(candles: FootprintCandle[]): HtfBiasState {
  const complete = candles.filter((c) => c.complete !== false);
  const c15 = resampleCandles(complete, "15m");
  const c1h = resampleCandles(complete, "1h");
  const c1d = resampleCandles(complete, "1d");
  const tf15 = leanFromCloses(c15.map((c) => c.close));
  const tf1h = leanFromCloses(c1h.map((c) => c.close));
  const tf1d = leanFromCloses(c1d.map((c) => c.close));

  const votes = [tf15, tf1h, tf1d].filter((v) => v !== "wait");
  const buyN = votes.filter((v) => v === "buy").length;
  const sellN = votes.filter((v) => v === "sell").length;
  let confirm: HtfLean = "wait";
  if (buyN >= 2 && sellN === 0) confirm = "buy";
  else if (sellN >= 2 && buyN === 0) confirm = "sell";
  else if (buyN >= 1 && sellN >= 1) confirm = "wait";
  else if (buyN === 1 && tf1h === "buy") confirm = "buy";
  else if (sellN === 1 && tf1h === "sell") confirm = "sell";

  const aligned = confirm !== "wait" && (tf15 === confirm || tf15 === "wait") && (tf1h === confirm || tf1h === "wait");

  return {
    tf15,
    tf1h,
    tf1d,
    confirm,
    aligned,
    // Arabic words only between the Latin "HTF" and the end — no mixed "15م:sell" tokens that
    // the bidi algorithm reorders into gibberish.
    summary:
      confirm === "wait"
        ? `الإطار الأعلى غير متفق — 15د ${AR_LEAN[tf15]} · ساعة ${AR_LEAN[tf1h]} · يومي ${AR_LEAN[tf1d]}`
        : `الإطار الأعلى يؤكد ${confirm === "buy" ? "الصعود" : "الهبوط"} — 15د ${AR_LEAN[tf15]} · ساعة ${AR_LEAN[tf1h]} · يومي ${AR_LEAN[tf1d]}`,
  };
}

/** True if LTF signal agrees with HTF confirm (or HTF wait → no hard block for soft lean). */
export function htfAllows(signal: HtfLean, htf: HtfBiasState, strict = true): boolean {
  if (signal === "wait") return true;
  if (htf.confirm === "wait") return !strict; // strict mode blocks when HTF unclear
  return htf.confirm === signal;
}
