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
