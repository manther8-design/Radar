// ============================================================
// VOL / SESSION FILTER — force WAIT in violent / open risk zones
// ============================================================

import type { FootprintCandle, MarketType } from "@/lib/types/market";

export interface VolSessionState {
  atrPct: number;
  atrMedianPct: number;
  elevated: boolean;
  sessionRisk: boolean;
  block: boolean;
  reason: string;
}

function atrPctSeries(candles: FootprintCandle[], lookback = 14): number[] {
  const slice = candles.filter((c) => c.complete !== false).slice(-(lookback + 20));
  if (slice.length < 3) return [];
  const out: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    const c = slice[i]!;
    const p = slice[i - 1]!;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    if (c.close > 0) out.push((tr / c.close) * 100);
  }
  return out;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** US cash equity regular session in UTC (approx 14:30–21:00). */
export function isUsCashOpenRisk(nowMs: number): boolean {
  const d = new Date(nowMs);
  const day = d.getUTCDay(); // 0 Sun … 6 Sat
  if (day === 0 || day === 6) return false;
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const open = 14 * 60 + 30;
  // First 45 minutes after open = high risk
  return mins >= open && mins < open + 45;
}

/**
 * Block discretionary entries when ATR is stretched vs its median,
 * or during the first ~45m of the US cash open (stocks/forex cash-like).
 * Crash/urgency paths can bypass via `allowUrgent`.
 */
export function calcVolSessionFilter(input: {
  candles: FootprintCandle[];
  now?: number;
  marketType?: MarketType | string;
}): VolSessionState {
  const series = atrPctSeries(input.candles, 14);
  const atrPct = series.at(-1) ?? 0;
  const atrMedianPct = median(series.slice(0, -1));
  const elevated = atrMedianPct > 0 && atrPct >= atrMedianPct * 1.85 && atrPct >= 0.55;

  const mt = input.marketType ?? "stocks";
  const now = input.now ?? Date.now();
  const sessionRisk =
    (mt === "stocks" || mt === "forex") && isUsCashOpenRisk(now);

  const block = elevated || sessionRisk;
  let reason = "تقلب/جلسة ضمن النطاق";
  if (elevated && sessionRisk) reason = "WAIT: افتتاح عنيف + ATR مرتفع";
  else if (elevated) reason = `WAIT: تقلب مرتفع ATR ${atrPct.toFixed(2)}% ≫ وسيط ${atrMedianPct.toFixed(2)}%`;
  else if (sessionRisk) reason = "WAIT: أول 45 د من افتتاح أمريكا — سيولة مضطربة";

  return { atrPct, atrMedianPct, elevated, sessionRisk, block, reason };
}
