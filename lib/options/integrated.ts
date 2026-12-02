/**
 * Phase 5.5 market context, Phase 6.0 integrated opportunity typing and the
 * Final Trade Setup Engine (§57). Setups are analysis only — this module never
 * places orders, and it returns null instead of inventing a contract.
 */
import type { HunterRow } from "./hunterEngine";
import type { TradeFlowSnapshot } from "@/lib/engine/equityTradeFlow";

// ───────────────────────── Market context ─────────────────────────

export interface IndexReading { symbol: string; changePct: number | null; price: number | null; source: string; delayed: boolean }
export type MarketRegime = "RISK-ON" | "RISK-OFF" | "TURBULENT" | "NEUTRAL" | "UNKNOWN";

export interface MarketContext {
  regime: MarketRegime;
  /** Multipliers applied to call / put opportunity scores (≤1 penalizes). */
  callModifier: number;
  putModifier: number;
  readings: IndexReading[];
  notes: string[];
  delayed: boolean;
}

export function marketContext(readings: IndexReading[]): MarketContext {
  const get = (s: string) => readings.find((r) => r.symbol === s);
  const spy = get("SPY")?.changePct ?? null, qqq = get("QQQ")?.changePct ?? null, iwm = get("IWM")?.changePct ?? null;
  const vixR = get("^VIX") ?? get("VIX");
  const vix = vixR?.price ?? null, vixChg = vixR?.changePct ?? null;
  const notes: string[] = [];
  const known = [spy, qqq, iwm].filter((x): x is number => x !== null);
  if (!known.length) return { regime: "UNKNOWN", callModifier: 1, putModifier: 1, readings, notes: ["No index data"], delayed: readings.some((r) => r.delayed) };
  const avg = known.reduce((a, b) => a + b, 0) / known.length;
  const breadth = known.filter((x) => x > 0).length / known.length;
  let regime: MarketRegime = "NEUTRAL";
  if ((vix !== null && vix >= 30) || (vixChg !== null && vixChg >= 15) || Math.abs(avg) >= 2.5) regime = "TURBULENT";
  else if (avg >= 0.5 && breadth >= 0.67) regime = "RISK-ON";
  else if (avg <= -0.5 && breadth <= 0.34) regime = "RISK-OFF";
  let callModifier = 1, putModifier = 1;
  if (regime === "TURBULENT") { callModifier = 0.85; putModifier = 0.9; notes.push("Turbulent market: all scores discounted"); }
  if (regime === "RISK-OFF") { callModifier = 0.9; notes.push("Risk-off tape works against calls"); }
  if (regime === "RISK-ON") { putModifier = 0.9; notes.push("Risk-on tape works against puts"); }
  if (vix !== null) notes.push(`VIX ${vix.toFixed(1)}`);
  return { regime, callModifier, putModifier, readings, notes, delayed: readings.some((r) => r.delayed) };
}

// ───────────────────────── Integrated opportunity types ─────────────────────────

export type OpportunityType =
  | "EARLY EQUITY ACCUMULATION" | "EARLY OPTIONS WHALE" | "CHEAP CONTRACT AWAKENING" | "HIGH PREMIUM FLOW"
  | "MULTI-STRIKE WHALE" | "BREAKOUT CONFIRMATION" | "OPTIONS ACCELERATION" | "HIGH CONVICTION OPPORTUNITY"
  | "WHALE TRAP" | "EXHAUSTION";

export interface IntegratedOpportunity {
  types: OpportunityType[];
  primary: OpportunityType | null;
  score: number;
  marketAdjusted: number;
  reasons: string[];
}

export function integrateOpportunity(row: HunterRow, opts: { inMultiStrikeCluster?: boolean; equity?: TradeFlowSnapshot | null; market?: MarketContext | null } = {}): IntegratedOpportunity {
  const types: OpportunityType[] = [];
  const reasons: string[] = [];
  const m = row.metrics;
  if (row.trap.score >= 45) types.push("WHALE TRAP");
  if (row.phase === "EXHAUSTION" || row.lifecycle === "EXHAUSTION") types.push("EXHAUSTION");
  if (opts.equity && opts.equity.dataMode === "live" && opts.equity.pressure.accumulation.state !== "NONE" && row.contract.right === "call") types.push("EARLY EQUITY ACCUMULATION");
  if (row.lifecycle === "EARLY WHALE" || (row.whale.score >= 60 && row.early.score >= 60)) types.push("EARLY OPTIONS WHALE");
  if (row.phase === "AWAKENING" && row.bucket !== null && ["0.01-0.09", "0.10-0.19", "0.20-0.30"].includes(row.bucket)) types.push("CHEAP CONTRACT AWAKENING");
  if (m.premiumFlow.anomaly >= 4) types.push("HIGH PREMIUM FLOW");
  if (opts.inMultiStrikeCluster) types.push("MULTI-STRIKE WHALE");
  if (row.confirmation.reasons.some((r) => r.includes("resistance") || r.includes("support"))) types.push("BREAKOUT CONFIRMATION");
  if (row.acceleration.flags.length > 0) types.push("OPTIONS ACCELERATION");
  const strong = row.whale.score >= 75 && row.early.score >= 70 && row.quality.score >= 55 && row.trap.score < 25 && row.dataConfidence.score >= 60 && row.confirmation.score >= 40;
  if (strong) types.push("HIGH CONVICTION OPPORTUNITY");
  // Weighted blend; quality & trap are shown separately but gate the blend.
  let score = row.early.score * 0.35 + row.whale.score * 0.25 + row.acceleration.score * 0.15 + row.explosion.score * 0.15 + row.confirmation.score * 0.1;
  if (row.trap.score >= 45) score *= 0.6;
  if (row.dataConfidence.score < 50) score *= 0.75;
  score = Math.round(score);
  const mod = opts.market ? (row.contract.right === "call" ? opts.market.callModifier : opts.market.putModifier) : 1;
  if (opts.market && mod < 1) reasons.push(...opts.market.notes);
  const order: OpportunityType[] = ["WHALE TRAP", "EXHAUSTION", "HIGH CONVICTION OPPORTUNITY", "EARLY OPTIONS WHALE", "CHEAP CONTRACT AWAKENING", "MULTI-STRIKE WHALE", "OPTIONS ACCELERATION", "HIGH PREMIUM FLOW", "BREAKOUT CONFIRMATION", "EARLY EQUITY ACCUMULATION"];
  const primary = order.find((t) => types.includes(t)) ?? null;
  return { types, primary, score, marketAdjusted: Math.round(score * mod), reasons };
}

// ───────────────────────── Options trade setup ─────────────────────────

export interface OptionsSetup {
  underlying: string;
  direction: "bullish" | "bearish";
  right: "CALL" | "PUT";
  strike: number;
  expiration: string;
  dte: number;
  premium: number;
  bid: number;
  ask: number;
  spreadPct: number;
  delta: number | null;
  iv: number | null;
  contractQuality: number;
  entryZone: [number, number];
  invalidation: { premium: number; underlying: number | null; note: string };
  targets: Array<{ label: string; premium: number; gainPct: number }>;
  risk: string;
  riskPerContract: number;
  reasoning: string[];
  disclaimer: string;
}

/**
 * Builds an analysis setup only when the row has real quotes and passes basic
 * tradability; otherwise returns null with the reason.
 */
export function buildOptionsSetup(row: HunterRow): { setup: OptionsSetup | null; reason?: string } {
  const m = row.metrics;
  if (m.bid === null || m.ask === null || m.premium === null) return { setup: null, reason: "No live quote — setup not generated" };
  if (!m.hasBid) return { setup: null, reason: "No bid — cannot define an exit" };
  if (row.dataConfidence.score < 40) return { setup: null, reason: "Data confidence too low" };
  if (row.trap.score >= 45) return { setup: null, reason: `Trap risk (${row.trap.level})` };
  const mid = (m.bid + m.ask) / 2;
  const entryHi = Math.min(m.ask, mid + (m.ask - mid) * 0.5);
  const entryLo = Math.max(m.bid, mid - (mid - m.bid) * 0.5);
  const stopPct = m.dte < 7 ? 0.35 : 0.45;
  const stop = +(mid * (1 - stopPct)).toFixed(2);
  const uInv = row.contract.right === "call" ? m.underlying?.support ?? null : m.underlying?.resistance ?? null;
  const targets = [50, 100, 200].map((g, i) => ({ label: `TP${i + 1}`, premium: +(mid * (1 + g / 100)).toFixed(2), gainPct: g }));
  return {
    setup: {
      underlying: row.contract.underlying, direction: row.contract.right === "call" ? "bullish" : "bearish", right: row.contract.right === "call" ? "CALL" : "PUT",
      strike: row.contract.strike, expiration: row.contract.expiration, dte: Math.round(m.dte * 10) / 10, premium: m.premium, bid: m.bid, ask: m.ask,
      spreadPct: m.spreadPct ?? 0, delta: m.delta, iv: m.iv, contractQuality: row.quality.score,
      entryZone: [+entryLo.toFixed(2), +entryHi.toFixed(2)],
      invalidation: { premium: stop, underlying: uInv, note: `Premium −${Math.round(stopPct * 100)}% from mid${uInv ? `, or underlying ${row.contract.right === "call" ? "below" : "above"} ${uInv}` : ""}, or activity → COOLING/INVALIDATED` },
      targets, risk: row.risk.level, riskPerContract: +((mid - stop) * row.contract.multiplier).toFixed(2),
      reasoning: row.explanation.positives.slice(0, 5),
      disclaimer: "Analysis only — not a recommendation and no order is placed. Cheap options can lose 100% of premium.",
    },
  };
}
