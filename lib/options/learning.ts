/**
 * Learning from paper-trade outcomes. Bounded, explainable adjustments only:
 * for a candidate's features (hour, symbol, day type, session, conviction band,
 * OI-confirmed), compare the smoothed win rate of past trades with that
 * feature against the overall win rate. Lifts are shrunk toward zero with few
 * samples (empirical-Bayes style) and the total adjustment is capped at ±10.
 * Nothing changes until there are MIN_TOTAL closed trades.
 */
import { convictionBand, returnPct, type PaperFeatures, type PaperTrade } from "./paperSim";

export const MIN_TOTAL = 30;
export const MIN_BUCKET = 8;
export const PRIOR_STRENGTH = 10;
export const MAX_ADJUST = 10;

export interface LearnedModel {
  ready: boolean;
  total: number;
  baseWinRate: number;
  /** feature → value → smoothed lift in win-rate points (−1..1). */
  lifts: Record<string, Record<string, { lift: number; n: number }>>;
  /** Win rate per conviction band (calibration table). */
  calibration: Record<string, { n: number; winRate: number }>;
}

const FEATURES: Array<[string, (f: PaperFeatures) => string]> = [
  ["hour", (f) => f.hour],
  ["underlying", (f) => f.underlying],
  ["dayType", (f) => f.dayType],
  ["session", (f) => f.session],
  ["right", (f) => f.right],
  ["dte", (f) => f.dteBucket],
  ["premium", (f) => f.premiumBucket],
  ["oiConfirmed", (f) => (f.oiConfirmed ? "yes" : "no")],
];

export const FEATURE_AR: Record<string, string> = {
  hour: "الساعة", underlying: "السهم", dayType: "نوع اليوم", session: "الجلسة", right: "الاتجاه", dte: "أيام الانتهاء", premium: "سعر العقد", oiConfirmed: "تأكيد OI",
};

export function buildModel(trades: PaperTrade[]): LearnedModel {
  const closed = trades.filter((t) => t.status !== "OPEN");
  const isWin = (t: PaperTrade) => (returnPct(t) ?? 0) > 0;
  const base = closed.length ? closed.filter(isWin).length / closed.length : 0;
  const lifts: LearnedModel["lifts"] = {};
  for (const [name, keyOf] of FEATURES) {
    const m = new Map<string, { n: number; w: number }>();
    for (const t of closed) { const k = keyOf(t.features); const c = m.get(k) ?? { n: 0, w: 0 }; c.n++; if (isWin(t)) c.w++; m.set(k, c); }
    lifts[name] = {};
    for (const [k, c] of m) {
      if (c.n < MIN_BUCKET) continue;
      const smoothed = (c.w + PRIOR_STRENGTH * base) / (c.n + PRIOR_STRENGTH);
      lifts[name][k] = { lift: smoothed - base, n: c.n };
    }
  }
  const calibration: LearnedModel["calibration"] = {};
  for (const t of closed) {
    const b = convictionBand(t.features.conviction);
    const c = calibration[b] ?? { n: 0, winRate: 0 };
    c.winRate = (c.winRate * c.n + (isWin(t) ? 1 : 0)) / (c.n + 1); c.n++;
    calibration[b] = c;
  }
  return { ready: closed.length >= MIN_TOTAL, total: closed.length, baseWinRate: base, lifts, calibration };
}

/** Conviction adjustment (±MAX_ADJUST) and the reasons behind it. */
export function learnedAdjustment(model: LearnedModel, f: Omit<PaperFeatures, "conviction" | "okCount" | "passed" | "buyShareEstimated">): { adjust: number; reasons: string[] } {
  if (!model.ready) return { adjust: 0, reasons: [] };
  let sum = 0;
  const reasons: string[] = [];
  for (const [name, keyOf] of FEATURES) {
    const k = keyOf(f as PaperFeatures);
    const l = model.lifts[name]?.[k];
    if (!l || Math.abs(l.lift) < 0.05) continue;
    sum += l.lift * 40; // 10 win-rate points ≈ 4 conviction points
    reasons.push(`${FEATURE_AR[name] ?? name} ${k}: ${l.lift > 0 ? "+" : ""}${Math.round(l.lift * 100)} نقطة نجاح (${l.n} صفقة)`);
  }
  const adjust = Math.max(-MAX_ADJUST, Math.min(MAX_ADJUST, Math.round(sum)));
  return { adjust, reasons: reasons.slice(0, 4) };
}
