/**
 * Exit tuning from real price paths ("what if" replays).
 * Each paper trade keeps a compact bid path that continues after its exit
 * (shadow window), so any stop / target / time-stop combination can be
 * replayed on what actually happened. Per bucket (all · premium · DTE) the
 * combination with the best expectancy is suggested when it beats the current
 * rule by a clear margin on enough trades. Nothing changes until applied.
 */
import type { PaperTrade } from "./paperSim";

export interface ExitParams { stopFrac: number; targetMult: number; maxHoldMin: number | null }
export const DEFAULT_EXIT = (dte: number): ExitParams => ({ stopFrac: dte < 7 ? 0.4 : 0.5, targetMult: 2, maxHoldMin: null });

export const STOP_GRID = [0.3, 0.4, 0.5, 0.6, 0.7];
export const TARGET_GRID = [1.5, 2, 2.5, 3];
export const HOLD_GRID: Array<number | null> = [60, 240, 24 * 60, null];
export const MIN_TUNE_TRADES = 20;
export const MIN_GAIN_POINTS = 5;

/** Replay one path: % return of the exit (stop at the bid that crossed, target at the target). */
export function replay(path: Array<[number, number]>, entry: number, p: ExitParams): number | null {
  if (!path.length || !(entry > 0)) return null;
  const stopPx = entry * (1 - p.stopFrac), targetPx = entry * p.targetMult;
  let last = path[0][1];
  for (const [m, bid] of path) {
    if (p.maxHoldMin !== null && m > p.maxHoldMin) return (last / entry - 1) * 100;
    if (bid >= targetPx) return (p.targetMult - 1) * 100;
    if (bid <= stopPx) return (bid / entry - 1) * 100;
    last = bid;
  }
  return (last / entry - 1) * 100;
}

export interface TuneResult {
  bucket: string;
  n: number;
  current: { params: ExitParams; expectancy: number; winRate: number };
  best: { params: ExitParams; expectancy: number; winRate: number };
  gain: number;
  suggest: boolean;
}

function evaluate(trades: PaperTrade[], p: ExitParams) {
  const rs = trades.map((t) => replay(t.path!, t.entry, p)).filter((x): x is number => x !== null);
  if (!rs.length) return { expectancy: 0, winRate: 0 };
  return { expectancy: rs.reduce((a, b) => a + b, 0) / rs.length, winRate: rs.filter((r) => r > 0).length / rs.length };
}

export function tuneBucket(bucket: string, trades: PaperTrade[], current: ExitParams): TuneResult | null {
  const usable = trades.filter((t) => t.path && t.path.length >= 3 && t.entry > 0);
  if (usable.length < MIN_TUNE_TRADES) return null;
  const cur = evaluate(usable, current);
  let best = { params: current, ...cur };
  for (const stopFrac of STOP_GRID) for (const targetMult of TARGET_GRID) for (const maxHoldMin of HOLD_GRID) {
    const p = { stopFrac, targetMult, maxHoldMin };
    const e = evaluate(usable, p);
    if (e.expectancy > best.expectancy) best = { params: p, ...e };
  }
  const gain = best.expectancy - cur.expectancy;
  return { bucket, n: usable.length, current: { params: current, ...cur }, best, gain, suggest: gain >= MIN_GAIN_POINTS && best.winRate >= 0.25 };
}

/** Buckets: all, by premium bucket, by DTE bucket (go trades only). */
export function tuneAll(trades: PaperTrade[], applied: Record<string, ExitParams>): TuneResult[] {
  const go = trades.filter((t) => (t.source ?? "go") === "go");
  const groups: Array<[string, PaperTrade[]]> = [["all", go]];
  for (const b of ["<0.5", "0.5-1", "1-2", "2+"]) groups.push([`premium:${b}`, go.filter((t) => t.features.premiumBucket === b)]);
  for (const b of ["0-2", "3-7", "8-21", "22+"]) groups.push([`dte:${b}`, go.filter((t) => t.features.dteBucket === b)]);
  const out: TuneResult[] = [];
  for (const [k, ts] of groups) {
    const cur = applied[k] ?? applied.all ?? { stopFrac: 0.5, targetMult: 2, maxHoldMin: null };
    const r = tuneBucket(k, ts, cur);
    if (r) out.push(r);
  }
  return out;
}

/** Exit params for a new trade: most specific applied bucket wins (DTE, then premium, then all). */
export function exitParamsFor(applied: Record<string, ExitParams>, dteBucket: string, premiumBucket: string, dte: number): ExitParams {
  return applied[`dte:${dteBucket}`] ?? applied[`premium:${premiumBucket}`] ?? applied.all ?? DEFAULT_EXIT(dte);
}

export const BUCKET_AR = (k: string) => k === "all" ? "كل الصفقات" : k.startsWith("premium:") ? `سعر العقد ${k.slice(8)}` : k.startsWith("dte:") ? `أيام الانتهاء ${k.slice(4)}` : k;
export const describeExit = (p: ExitParams) => `وقف ${Math.round(p.stopFrac * 100)}% · هدف ×${p.targetMult} · ${p.maxHoldMin === null ? "حتى 3 أيام" : p.maxHoldMin < 60 * 24 ? `خروج بعد ${p.maxHoldMin >= 60 ? p.maxHoldMin / 60 + " س" : p.maxHoldMin + " د"}` : "خروج بعد يوم"}`;

/* ───────────── v4.24: alternative exit policies on the same entries ───────────── */

/** Sell half at 2× entry, then trail the rest at `trail` below its peak; stop before the half. */
export function replayHalfTrail(path: Array<[number, number]>, entry: number, stopFrac: number, trail = 0.3): number | null {
  if (!path.length || !(entry > 0)) return null;
  const stopPx = entry * (1 - stopFrac);
  let half = false, peak = 0, last = path[0][1];
  for (const [, bid] of path) {
    last = bid;
    if (!half) {
      if (bid <= stopPx) return (bid / entry - 1) * 100;
      if (bid >= entry * 2) { half = true; peak = bid; }
      continue;
    }
    peak = Math.max(peak, bid);
    if (bid <= peak * (1 - trail)) return (0.5 * (2 - 1) + 0.5 * (bid / entry - 1)) * 100;
  }
  return half ? (0.5 * 1 + 0.5 * (last / entry - 1)) * 100 : (last / entry - 1) * 100;
}

/** Same stop/target, but always out by `closeMin` (NY minute, 15:45) of the entry day. */
export function replayDayTrade(path: Array<[number, number]>, entry: number, entryAt: number, p: ExitParams, closeMin = 15 * 60 + 45): number | null {
  const d = new Date(entryAt);
  const nyMin = Number(d.toLocaleString("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" })) * 60
    + Number(d.toLocaleString("en-US", { timeZone: "America/New_York", minute: "2-digit" }));
  const until = Math.max(1, closeMin - nyMin);
  return replay(path, entry, { ...p, maxHoldMin: until });
}

/** Trailing stop only (no fixed target): exit when the bid falls `trail` below its peak, or at the stop. */
export function replayTrailOnly(path: Array<[number, number]>, entry: number, stopFrac: number, trail = 0.4): number | null {
  if (!path.length || !(entry > 0)) return null;
  const stopPx = entry * (1 - stopFrac);
  let peak = entry, last = path[0][1];
  for (const [, bid] of path) {
    last = bid;
    if (bid <= stopPx && peak <= entry) return (bid / entry - 1) * 100;
    peak = Math.max(peak, bid);
    if (peak > entry * 1.3 && bid <= peak * (1 - trail)) return (bid / entry - 1) * 100;
  }
  return (last / entry - 1) * 100;
}

export interface ExitPolicyRow { key: string; label: string; n: number; expectancy: number; winRate: number }

/** Compare exit policies on GO trades that have a recorded price path (same entries for all). */
export function compareExitPolicies(trades: PaperTrade[], current: (t: PaperTrade) => ExitParams): ExitPolicyRow[] {
  const usable = trades.filter((t) => t.path && t.path.length >= 3 && t.entry > 0 && t.status !== "OPEN");
  const run = (key: string, label: string, f: (t: PaperTrade) => number | null): ExitPolicyRow => {
    const rs = usable.map(f).filter((x): x is number => x !== null);
    return { key, label, n: rs.length, expectancy: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0, winRate: rs.length ? rs.filter((r) => r > 0).length / rs.length : 0 };
  };
  return [
    run("actual", "الفعلي (كما أُغلقت)", (t) => (t.exit !== null ? (t.exit / t.entry - 1) * 100 : null)),
    run("rule", "القاعدة الحالية (إعادة على المسار)", (t) => replay(t.path!, t.entry, current(t))),
    run("half", "بيع النصف عند الدبل + وقف متحرك 30%", (t) => replayHalfTrail(t.path!, t.entry, current(t).stopFrac)),
    run("day", "خروج نفس اليوم 15:45", (t) => replayDayTrade(t.path!, t.entry, t.entryAt, current(t))),
    run("x3", "هدف 3× بنفس الوقف", (t) => replay(t.path!, t.entry, { ...current(t), targetMult: 3, maxHoldMin: null })),
    run("trail", "بلا هدف · وقف متحرك 40% بعد +30%", (t) => replayTrailOnly(t.path!, t.entry, current(t).stopFrac)),
  ];
}
