/**
 * Learning from paper-trade outcomes (GO trades only). Bounded and explainable:
 *
 *  1. Lifts — for every feature value (hour, stock, day type, session,
 *     direction, DTE, premium, OI-confirmed, each analyst check passed/failed,
 *     and interactions such as direction×day-type) the recency-weighted,
 *     prior-shrunk win rate vs the base rate. Conviction adjustment = Σ lifts,
 *     capped at ±MAX_ADJUST.
 *  2. Check weights — which of the analyst's questions actually separate
 *     winners from losers (lift when passed − lift when not).
 *  3. Auto-blocks — conditions that lose consistently (n ≥ BLOCK_MIN,
 *     win rate ≥ 20 points under base and average return ≤ −10 %) become
 *     entry blocks when the user enables them.
 *  4. Calibration — real win rate per conviction band.
 * Recency: a trade's weight halves every HALF_LIFE_DAYS so the model follows
 * regime changes. Nothing is used before MIN_TOTAL closed trades.
 */
import { betKey, convictionBand, returnPct, type PaperFeatures, type PaperTrade } from "./paperSim";

export const MIN_TOTAL = 30;
export const MIN_BUCKET = 8;
export const PRIOR_STRENGTH = 10;
export const MAX_ADJUST = 10;
export const HALF_LIFE_DAYS = 20;
export const BLOCK_MIN = 15;
export const CHECK_KEYS = ["money", "side", "stock", "liquidity", "math", "timing"] as const;

export type CandidateFeatures = Omit<PaperFeatures, "conviction" | "okCount" | "buyShareEstimated">;
type Fn = (f: CandidateFeatures) => string;

const hourBand = (h: string) => { const n = Number(h); return n < 10 ? "open" : n < 12 ? "morning" : n < 14 ? "midday" : "late"; };

export const FEATURES: Array<[string, Fn]> = [
  ["hour", (f) => f.hour],
  ["underlying", (f) => f.underlying],
  ["dayType", (f) => f.dayType],
  ["session", (f) => f.session],
  ["right", (f) => f.right],
  ["dte", (f) => f.dteBucket],
  ["premium", (f) => f.premiumBucket],
  ["oiConfirmed", (f) => (f.oiConfirmed ? "yes" : "no")],
  ["gamma", (f) => f.gamma ?? "na"],
  ...CHECK_KEYS.map((k) => [`check:${k}`, (f: CandidateFeatures) => ((f.passed ?? []).includes(k) ? "pass" : "no")] as [string, Fn]),
  ["right×dayType", (f) => `${f.right}·${f.dayType}`],
  ["right×hourBand", (f) => `${f.right}·${hourBand(f.hour)}`],
  ["right×session", (f) => `${f.right}·${f.session}`],
  ["right×gamma", (f) => `${f.right}·${f.gamma ?? "na"}`],
];

export const FEATURE_AR: Record<string, string> = {
  hour: "الساعة", underlying: "السهم", dayType: "نوع اليوم", session: "الجلسة", right: "الاتجاه", dte: "أيام الانتهاء", premium: "سعر العقد", oiConfirmed: "تأكيد OI", gamma: "منطقة الجاما", "right×gamma": "الاتجاه × الجاما",
  "check:money": "سؤال: مال جديد", "check:side": "سؤال: شراء أم بيع", "check:stock": "سؤال: تأكيد السهم", "check:liquidity": "سؤال: سهولة التداول", "check:math": "سؤال: الحركة واقعية", "check:timing": "سؤال: التوقيت",
  "right×dayType": "الاتجاه × نوع اليوم", "right×hourBand": "الاتجاه × وقت اليوم", "right×session": "الاتجاه × الجلسة",
};
export const VALUE_AR = (v: string) => v
  .replace("TREND_DOWN", "هبوط عام").replace("TREND_UP", "صعود عام").replace("CHOP", "متذبذب").replace("UNKNOWN", "غير محدد")
  .replace("call", "كول").replace("put", "بوت").replace("PRE", "ما قبل الافتتاح").replace("RTH", "الرسمية")
  .replace("open", "أول ساعة").replace("morning", "الصباح").replace("midday", "الظهر").replace("late", "آخر اليوم")
  .replace(/(^|·)neg$/, "$1تحت الزيرو جاما").replace(/(^|·)pos$/, "$1فوق الزيرو جاما").replace(/(^|·)na$/, "$1جاما غير محسوبة")
  .replace(/^pass$/, "نجح").replace(/^no$/, "لم ينجح").replace(/^yes$/, "نعم");

export interface Lift { lift: number; n: number; winRate: number; avgReturn: number }
export interface Block { feature: string; value: string; n: number; winRate: number; avgReturn: number; text: string }
export interface CheckWeight { key: string; whenPass: number | null; whenNot: number | null; edge: number | null; n: number }

export interface LearnedModel {
  ready: boolean;
  total: number;
  baseWinRate: number;
  lifts: Record<string, Record<string, Lift>>;
  calibration: Record<string, { n: number; winRate: number }>;
  checkWeights: CheckWeight[];
  blocks: Block[];
  builtAt: number;
}

const DAY = 86_400_000;

export function buildModel(all: PaperTrade[], now = Date.now()): LearnedModel {
  const closed = all.filter((t) => t.status !== "OPEN" && (t.source ?? "go") === "go");
  const isWin = (t: PaperTrade) => (returnPct(t) ?? 0) > 0;
  // v4.23: trades on the same bet (underlying + direction + day) share one vote, so ten SPY puts
  // from one falling morning do not teach the model ten times the same lesson.
  const betSize = new Map<string, number>();
  for (const t of closed) betSize.set(betKey(t), (betSize.get(betKey(t)) ?? 0) + 1);
  const w = (t: PaperTrade) => Math.pow(0.5, Math.max(0, (now - (t.exitAt ?? t.entryAt)) / DAY) / HALF_LIFE_DAYS) / (betSize.get(betKey(t)) ?? 1);
  const W = closed.reduce((s, t) => s + w(t), 0);
  const base = W > 0 ? closed.reduce((s, t) => s + (isWin(t) ? w(t) : 0), 0) / W : 0;
  const lifts: LearnedModel["lifts"] = {};
  for (const [name, keyOf] of FEATURES) {
    const m = new Map<string, { n: number; wn: number; ww: number; ret: number }>();
    for (const t of closed) {
      const k = keyOf(t.features as CandidateFeatures);
      const c = m.get(k) ?? { n: 0, wn: 0, ww: 0, ret: 0 };
      c.n++; c.wn += w(t); if (isWin(t)) c.ww += w(t); c.ret += returnPct(t) ?? 0;
      m.set(k, c);
    }
    lifts[name] = {};
    for (const [k, c] of m) {
      if (c.n < MIN_BUCKET) continue;
      const smoothed = (c.ww + PRIOR_STRENGTH * base) / (c.wn + PRIOR_STRENGTH);
      lifts[name][k] = { lift: smoothed - base, n: c.n, winRate: c.wn > 0 ? c.ww / c.wn : 0, avgReturn: c.ret / c.n };
    }
  }
  const calibration: LearnedModel["calibration"] = {};
  for (const t of closed) {
    const b = convictionBand(t.features.conviction);
    const c = calibration[b] ?? { n: 0, winRate: 0 };
    c.winRate = (c.winRate * c.n + (isWin(t) ? 1 : 0)) / (c.n + 1); c.n++;
    calibration[b] = c;
  }
  const checkWeights: CheckWeight[] = CHECK_KEYS.map((k) => {
    const L = lifts[`check:${k}`] ?? {};
    const p = L.pass?.winRate ?? null, q = L.no?.winRate ?? null;
    return { key: k, whenPass: p, whenNot: q, edge: p !== null && q !== null ? p - q : null, n: (L.pass?.n ?? 0) + (L.no?.n ?? 0) };
  });
  const blocks: Block[] = [];
  for (const [name, vals] of Object.entries(lifts)) {
    if (name.startsWith("check:")) continue; // missing a check is handled by weights, not blocks
    for (const [v, l] of Object.entries(vals)) {
      if (l.n >= BLOCK_MIN && l.winRate <= base - 0.2 && l.avgReturn <= -10) {
        blocks.push({ feature: name, value: v, n: l.n, winRate: l.winRate, avgReturn: l.avgReturn, text: `${FEATURE_AR[name] ?? name} «${VALUE_AR(v)}»: نجاح ${Math.round(l.winRate * 100)}% ومتوسط ${l.avgReturn.toFixed(0)}% في ${l.n} صفقة` });
      }
    }
  }
  return { ready: closed.length >= MIN_TOTAL, total: closed.length, baseWinRate: base, lifts, calibration, checkWeights, blocks, builtAt: now };
}

/** Conviction adjustment (±MAX_ADJUST) and the strongest reasons. */
export function learnedAdjustment(model: LearnedModel, f: CandidateFeatures): { adjust: number; reasons: string[] } {
  if (!model.ready) return { adjust: 0, reasons: [] };
  let sum = 0;
  const parts: Array<{ v: number; text: string }> = [];
  for (const [name, keyOf] of FEATURES) {
    const k = keyOf(f);
    const l = model.lifts[name]?.[k];
    if (!l || Math.abs(l.lift) < 0.05) continue;
    // interactions overlap with their single features: count them at half weight
    const weight = name.includes("×") ? 0.5 : 1;
    sum += l.lift * 40 * weight; // 10 win-rate points ≈ 4 conviction points
    parts.push({ v: Math.abs(l.lift), text: `${FEATURE_AR[name] ?? name} «${VALUE_AR(k)}»: ${l.lift > 0 ? "+" : ""}${Math.round(l.lift * 100)} نقطة نجاح (${l.n} صفقة)` });
  }
  const adjust = Math.max(-MAX_ADJUST, Math.min(MAX_ADJUST, Math.round(sum)));
  return { adjust, reasons: parts.sort((a, b) => b.v - a.v).slice(0, 4).map((p) => p.text) };
}

/** First learned block that matches this candidate (null = allowed). */
export function learnedBlock(model: LearnedModel, f: CandidateFeatures): Block | null {
  if (!model.ready) return null;
  for (const b of model.blocks) {
    const fn = FEATURES.find(([n]) => n === b.feature)?.[1];
    if (fn && fn(f) === b.value) return b;
  }
  return null;
}
