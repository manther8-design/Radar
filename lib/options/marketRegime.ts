/**
 * Whole-market day type from SPY / QQQ / IWM intraday tape + watchlist breadth.
 * A trend day is when the indices agree (VWAP side, opening-range break, %
 * change) and most watched stocks sit on the same side of their VWAP. Used to
 * catch one-way days early: block counter-trend entries, favour with-trend
 * contracts and suggest an index contract.
 */
import type { UnderlyingTape } from "./entrySignal";

export type DayKind = "TREND_DOWN" | "TREND_UP" | "CHOP" | "UNKNOWN";
export const INDEX_SYMBOLS = ["SPY", "QQQ", "IWM"] as const;

export interface IndexRead { symbol: string; price: number; vwap: number | null; changePct: number | null; downVotes: number; upVotes: number; note: string }
export interface DayType {
  kind: DayKind;
  /** 0–100 */
  strength: number;
  breadthBelowVwap: number | null;
  breadthCount: number;
  indices: IndexRead[];
  reasons: string[];
  at: number;
}

const p2 = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`;

export function readIndex(symbol: string, t: UnderlyingTape, prevClose: number | null): IndexRead | null {
  if (t.price === null) return null;
  const changePct = prevClose ? (t.price / prevClose - 1) * 100 : t.open ? (t.price / t.open - 1) * 100 : null;
  let down = 0, up = 0;
  const notes: string[] = [];
  if (t.vwap !== null) { if (t.price < t.vwap) { down++; notes.push("تحت VWAP"); } else { up++; notes.push("فوق VWAP"); } }
  if (t.orLow != null && t.price < t.orLow) { down++; notes.push("كسر قاع أول 15 د"); }
  if (t.orHigh != null && t.price > t.orHigh) { up++; notes.push("اخترق قمة أول 15 د"); }
  if (changePct !== null) { if (changePct <= -0.5) down++; else if (changePct >= 0.5) up++; notes.push(p2(changePct)); }
  return { symbol, price: t.price, vwap: t.vwap, changePct, downVotes: down, upVotes: up, note: notes.join(" · ") };
}

export function computeDayType(indices: IndexRead[], watchTapes: UnderlyingTape[], now: number): DayType {
  const withVwap = watchTapes.filter((t) => t.price !== null && t.vwap !== null);
  const below = withVwap.filter((t) => (t.price as number) < (t.vwap as number)).length;
  const breadth = withVwap.length >= 4 ? below / withVwap.length : null;
  const base: DayType = { kind: "UNKNOWN", strength: 0, breadthBelowVwap: breadth, breadthCount: withVwap.length, indices, reasons: [], at: now };
  if (indices.length < 2) { base.reasons.push("بيانات المؤشرات غير كافية بعد"); return base; }
  const downIdx = indices.filter((i) => i.downVotes >= 2).length;
  const upIdx = indices.filter((i) => i.upVotes >= 2).length;
  const need = Math.min(2, indices.length);
  const avg = (k: "downVotes" | "upVotes") => indices.reduce((s, i) => s + i[k], 0) / (indices.length * 3);
  if (downIdx >= need && (breadth === null || breadth >= 0.6)) {
    base.kind = "TREND_DOWN";
    base.strength = Math.round(100 * (0.6 * avg("downVotes") + 0.4 * (breadth ?? avg("downVotes"))));
    base.reasons.push(`${downIdx}/${indices.length} مؤشرات في هبوط`);
  } else if (upIdx >= need && (breadth === null || breadth <= 0.4)) {
    base.kind = "TREND_UP";
    base.strength = Math.round(100 * (0.6 * avg("upVotes") + 0.4 * (breadth !== null ? 1 - breadth : avg("upVotes"))));
    base.reasons.push(`${upIdx}/${indices.length} مؤشرات في صعود`);
  } else {
    base.kind = "CHOP";
    base.strength = Math.round(100 * Math.abs(avg("downVotes") - avg("upVotes")));
    base.reasons.push("المؤشرات غير متفقة — يوم متذبذب");
  }
  if (breadth !== null) base.reasons.push(`${Math.round(breadth * 100)}% من أسهم القائمة تحت VWAP (${withVwap.length})`);
  for (const i of indices) base.reasons.push(`${i.symbol}: ${i.note}`);
  return base;
}

/** Conviction adjustment for a contract given the day type. */
export function regimeAdjust(kind: DayKind, right: "call" | "put"): number {
  if (kind === "TREND_DOWN") return right === "put" ? 8 : -15;
  if (kind === "TREND_UP") return right === "call" ? 8 : -15;
  return 0;
}
