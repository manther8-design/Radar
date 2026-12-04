/**
 * Diversification guard for GO signals: limits per stock, per correlation
 * cluster, per direction and total open risk, so one sudden reversal can't
 * hit every position at once. Candidates are approved strongest-first.
 */
import { clusterOf, clusterLabel } from "./sectors";

export interface DiversifyRules {
  maxPerUnderlying: number;
  maxPerCluster: number;
  maxOpen: number;
  /** Max share of open positions in one direction (0–1); trend days allow +0.15. */
  maxSameDirection: number;
  /** Max open risk in dollars (Σ per-trade risk). */
  maxOpenRisk: number;
}
export const DEFAULT_DIVERSIFY = (riskDollars: number): DiversifyRules => ({ maxPerUnderlying: 1, maxPerCluster: 2, maxOpen: 8, maxSameDirection: 0.75, maxOpenRisk: riskDollars * 6 });

export interface OpenPosition { underlying: string; right: "call" | "put"; risk: number }
export interface Candidate { id: string; underlying: string; right: "call" | "put"; conviction: number; risk: number }

export function exposure(open: OpenPosition[]) {
  const byCluster = new Map<string, number>(), byUnd = new Map<string, number>();
  let calls = 0, puts = 0, risk = 0;
  for (const p of open) {
    byUnd.set(p.underlying, (byUnd.get(p.underlying) ?? 0) + 1);
    const c = clusterOf(p.underlying); byCluster.set(c, (byCluster.get(c) ?? 0) + 1);
    if (p.right === "call") calls++; else puts++;
    risk += p.risk;
  }
  return { byCluster, byUnd, calls, puts, risk, total: open.length };
}

/** Returns id → block reason for candidates that would break a rule (others are approved). */
export function diversify(cands: Candidate[], open: OpenPosition[], rules: DiversifyRules, trendDay: boolean): Record<string, string> {
  const blocked: Record<string, string> = {};
  const book = [...open];
  for (const c of [...cands].sort((a, b) => b.conviction - a.conviction)) {
    const e = exposure(book);
    const cl = clusterOf(c.underlying);
    let why: string | null = null;
    if ((e.byUnd.get(c.underlying) ?? 0) >= rules.maxPerUnderlying) why = `عندك ${e.byUnd.get(c.underlying)} مركز على ${c.underlying}`;
    else if ((e.byCluster.get(cl) ?? 0) >= rules.maxPerCluster) why = `عندك ${e.byCluster.get(cl)} مراكز في ${clusterLabel(cl)} — تتحرك معاً`;
    else if (e.total >= rules.maxOpen) why = `الحد الأقصى ${rules.maxOpen} مراكز مفتوحة`;
    else if (e.risk + c.risk > rules.maxOpenRisk) why = `المخاطرة المفتوحة ${Math.round(e.risk)}$ + ${Math.round(c.risk)}$ تتجاوز ${Math.round(rules.maxOpenRisk)}$`;
    else {
      const same = (c.right === "call" ? e.calls : e.puts) + 1;
      const limit = Math.min(1, rules.maxSameDirection + (trendDay ? 0.15 : 0));
      if (e.total + 1 >= 4 && same / (e.total + 1) > limit) why = `${Math.round((same / (e.total + 1)) * 100)}% من المراكز ${c.right === "call" ? "كول" : "بوت"} — انعكاس مفاجئ يضربها كلها`;
    }
    if (why) blocked[c.id] = `تنويع: ${why}`;
    else book.push({ underlying: c.underlying, right: c.right, risk: c.risk });
  }
  return blocked;
}
