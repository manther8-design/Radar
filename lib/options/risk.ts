/**
 * v4.24 — daily risk manager for GO paper trades (pure).
 * • Daily loss limit: realised + open P&L of today's GO trades. At the limit, no new GO trades today.
 * • Max open bets: independent bets (underlying + direction) open at once.
 * • Sizing: contracts by conviction (1 below 85, 2 from 85) when enabled.
 */
import { betKey, closedDollars, livePnl, type PaperTrade } from "./paperSim";

export interface RiskSettings { dailyLossLimit: number; maxOpenBets: number; sizing: boolean }
export const DEFAULT_RISK: RiskSettings = { dailyLossLimit: 300, maxOpenBets: 4, sizing: true };

export interface RiskToday { realized: number; unrealized: number; total: number; openBets: number; usedPct: number }

export function riskToday(trades: PaperTrade[], today: string, s: RiskSettings, nyDate: (ms: number) => string): RiskToday {
  const go = trades.filter((t) => (t.source ?? "go") === "go");
  const realized = go.filter((t) => t.status !== "OPEN" && t.exitAt !== null && nyDate(t.exitAt) === today).reduce((a, t) => a + closedDollars(t), 0);
  const open = go.filter((t) => t.status === "OPEN");
  const unrealized = open.reduce((a, t) => a + (livePnl(t)?.dollars ?? 0), 0);
  const total = realized + unrealized;
  const openBets = new Set(open.map((t) => `${t.features?.underlying}|${t.features?.right}`)).size;
  return { realized, unrealized, total, openBets, usedPct: s.dailyLossLimit > 0 ? Math.max(0, -total) / s.dailyLossLimit : 0 };
}

/** May a new GO trade open on this bet? */
export function riskGate(r: RiskToday, s: RiskSettings, bet: { underlying: string; right: string }, trades: PaperTrade[]): { ok: boolean; reason: string | null } {
  if (s.dailyLossLimit > 0 && r.total <= -s.dailyLossLimit) return { ok: false, reason: `بلغت حد الخسارة اليومي (${Math.round(r.total)}$ من −${s.dailyLossLimit}$) — لا صفقات جديدة اليوم` };
  const alreadyOpen = trades.some((t) => t.status === "OPEN" && (t.source ?? "go") === "go" && t.features?.underlying === bet.underlying && t.features?.right === bet.right);
  if (!alreadyOpen && s.maxOpenBets > 0 && r.openBets >= s.maxOpenBets) return { ok: false, reason: `${r.openBets} رهانات مفتوحة (الحد ${s.maxOpenBets}) — انتظر إغلاق أحدها` };
  return { ok: true, reason: null };
}

export function qtyFor(conviction: number, s: RiskSettings): number {
  return s.sizing && conviction >= 85 ? 2 : 1;
}

export { betKey };
