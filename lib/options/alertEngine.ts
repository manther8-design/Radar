/**
 * Options alert engine (12 graded alert types) with cooldown, duplicate
 * suppression, escalation and a per-contract rate limit. An alert is emitted
 * only on a material change: a new type, a higher severity, a state change,
 * or a score jump — never 20 alerts for one contract in a minute.
 */
import type { HunterRow } from "./hunterEngine";
import type { HunterConfig } from "./scanner";
import { contractLabel } from "./occ";

export type OptionsAlertType =
  | "DORMANT AWAKENING" | "UNUSUAL ACTIVITY" | "WHALE ACTIVITY" | "EARLY WHALE" | "STRONG WHALE"
  | "PREMIUM ACCELERATION" | "CONTRACT ACCELERATION" | "EXPLOSION" | "WHALE TRAP" | "EXIT WARNING"
  | "COOLING" | "INVALIDATED";

export const ALERT_SEVERITY: Record<OptionsAlertType, number> = {
  "DORMANT AWAKENING": 1, "UNUSUAL ACTIVITY": 2, "WHALE ACTIVITY": 3, "EARLY WHALE": 4, "STRONG WHALE": 5,
  "PREMIUM ACCELERATION": 4, "CONTRACT ACCELERATION": 4, EXPLOSION: 5, "WHALE TRAP": 4, "EXIT WARNING": 4,
  COOLING: 2, INVALIDATED: 3,
};

export interface OptionsAlert {
  id: string;
  type: OptionsAlertType;
  contractId: string;
  label: string;
  underlying: string;
  strike: number;
  expiration: string;
  dte: number;
  premium: number | null;
  whale: number;
  early: number;
  acceleration: number;
  quality: number;
  trap: number;
  confirmation: string;
  state: string;
  activitySummary: string;
  triggerReasons: string[];
  negatives: string[];
  timestamp: number;
  dataSource: string;
  dataConfidence: number;
  escalation: boolean;
  /** Generated from a free/indicative feed — for testing the pipeline, not for trading. */
  test: boolean;
}

interface History { lastAt: Map<OptionsAlertType, number>; lastScore: Map<OptionsAlertType, number>; maxSeverity: number; recent: number[]; lastState: string }

export interface AlertEngineOptions {
  cooldownMs: number;
  /** Score improvement that bypasses cooldown for the same type. */
  escalationDelta: number;
  /** Max alerts per contract per minute. */
  maxPerMinute: number;
  /** Alerts are never emitted when data confidence is below this. */
  minDataConfidence: number;
  /** Max alerts per minute across ALL contracts (strongest first). */
  maxGlobalPerMinute: number;
}

export class OptionsAlertEngine {
  private history = new Map<string, History>();
  private globalRecent: number[] = [];
  private readonly opts: AlertEngineOptions;

  constructor(options: Partial<AlertEngineOptions> = {}) {
    this.opts = { cooldownMs: 5 * 60_000, escalationDelta: 10, maxPerMinute: 2, minDataConfidence: 25, maxGlobalPerMinute: 8, ...options };
  }

  /** Which alert types the row currently qualifies for (before quality gates). */
  static candidates(r: HunterRow, cfg: Pick<HunterConfig, "alertMinWhale" | "alertMinEarly">): OptionsAlertType[] {
    const out: OptionsAlertType[] = [];
    const m = r.metrics;
    if (r.phaseTransition?.to === "AWAKENING") out.push("DORMANT AWAKENING");
    if (m.isUnusual) out.push("UNUSUAL ACTIVITY");
    if (m.largeTrades15m >= 1 && r.whale.score >= 30) out.push("WHALE ACTIVITY");
    if (r.whale.score >= cfg.alertMinWhale && r.early.score >= cfg.alertMinEarly && (r.lifecycle === "EARLY WHALE" || r.lifecycle === "AWAKENING" || r.lifecycle === "WATCHING")) out.push("EARLY WHALE");
    if (r.whale.score >= Math.max(75, cfg.alertMinWhale + 10) && r.confirmation.score >= 40) out.push("STRONG WHALE");
    if (r.acceleration.flags.includes("PREMIUM ACCELERATION")) out.push("PREMIUM ACCELERATION");
    if (r.acceleration.flags.includes("FULL ACCELERATION") || (r.acceleration.flags.includes("ACTIVITY ACCELERATION") && r.acceleration.flags.includes("PRICE ACCELERATION"))) out.push("CONTRACT ACCELERATION");
    if (r.phase === "EXPLOSION") out.push("EXPLOSION");
    if (r.trap.score >= 45 && (m.isUnusual || r.whale.score >= 40)) out.push("WHALE TRAP");
    if (r.phase === "EXHAUSTION" || ((m.drawdownFromPeakPct ?? 0) <= -25 && (m.priceChangeSinceUnusualPct ?? 0) > 30)) out.push("EXIT WARNING");
    if (r.lastTransition?.to === "COOLING") out.push("COOLING");
    if (r.lastTransition?.to === "INVALIDATED") out.push("INVALIDATED");
    return out;
  }

  process(rows: HunterRow[], cfg: HunterConfig, now: number, dataSource: string, test = false): OptionsAlert[] {
    const out: OptionsAlert[] = [];
    this.globalRecent = this.globalRecent.filter((t) => now - t < 60_000);
    // Strongest contracts claim the global budget first.
    const ordered = [...rows].sort((a, b) => Math.max(b.whale.score, b.early.score, b.trap.score) - Math.max(a.whale.score, a.early.score, a.trap.score));
    for (const r of ordered) {
      if (this.globalRecent.length >= this.opts.maxGlobalPerMinute) break;
      // Never alert on demo / missing data or contracts the user has filtered out (traps excepted).
      if (r.dataConfidence.label === "DEMO" || r.dataConfidence.label === "NO LIVE DATA") continue;
      if (r.dataConfidence.score < this.opts.minDataConfidence) continue;
      const types = OptionsAlertEngine.candidates(r, cfg).filter((t) => r.eligibility.eligible || t === "WHALE TRAP" || t === "EXIT WARNING" || t === "INVALIDATED");
      if (!types.length) continue;
      const h = this.history.get(r.contract.id) ?? { lastAt: new Map(), lastScore: new Map(), maxSeverity: 0, recent: [], lastState: "" };
      h.recent = h.recent.filter((t) => now - t < 60_000);
      // Highest severity first so the rate limit keeps the most important alert.
      types.sort((a, b) => ALERT_SEVERITY[b] - ALERT_SEVERITY[a]);
      for (const type of types) {
        if (h.recent.length >= this.opts.maxPerMinute || this.globalRecent.length >= this.opts.maxGlobalPerMinute) break;
        const score = Math.max(r.whale.score, r.early.score, r.acceleration.score);
        const last = h.lastAt.get(type);
        const lastScore = h.lastScore.get(type) ?? -Infinity;
        const severity = ALERT_SEVERITY[type];
        const escalation = severity > h.maxSeverity && h.maxSeverity > 0;
        const stateChanged = h.lastState !== r.lifecycle;
        const inCooldown = last !== undefined && now - last < this.opts.cooldownMs;
        const scoreJump = score - lastScore >= this.opts.escalationDelta;
        if (inCooldown && !scoreJump && !(stateChanged && type !== "UNUSUAL ACTIVITY")) continue;
        if (last !== undefined && !inCooldown && score <= lastScore && !stateChanged && !escalation) {
          // Same alert, no new information since last time: suppress duplicate.
          h.lastAt.set(type, now);
          continue;
        }
        h.lastAt.set(type, now);
        h.lastScore.set(type, score);
        h.maxSeverity = Math.max(h.maxSeverity, severity);
        h.recent.push(now);
        this.globalRecent.push(now);
        out.push(this.build(type, r, now, dataSource, escalation, test));
      }
      h.lastState = r.lifecycle;
      this.history.set(r.contract.id, h);
    }
    return out;
  }

  private build(type: OptionsAlertType, r: HunterRow, now: number, dataSource: string, escalation: boolean, test: boolean): OptionsAlert {
    const m = r.metrics;
    const summary = [
      `Vol 5m ${Math.round(m.windows[300].volume)} (${m.volumeRatio5m.toFixed(1)}× baseline)`,
      m.tradeLevel ? `${m.largeTrades15m} large prints` : "snapshot data",
      `premium flow ${m.premiumFlow.acceleration > 0 ? "accelerating" : "steady"}`,
    ].join(" · ");
    return {
      id: `${r.contract.id}|${type}|${now}`, type, contractId: r.contract.id, label: contractLabel(r.contract),
      underlying: r.contract.underlying, strike: r.contract.strike, expiration: r.contract.expiration, dte: Math.round(m.dte * 10) / 10,
      premium: m.premium, whale: r.whale.score, early: r.early.score, acceleration: r.acceleration.score, quality: r.quality.score,
      trap: r.trap.score, confirmation: r.confirmation.level, state: r.lifecycle, activitySummary: summary,
      triggerReasons: r.explanation.positives.slice(0, 6), negatives: r.explanation.negatives.slice(0, 6),
      timestamp: now, dataSource, dataConfidence: r.dataConfidence.score, escalation, test,
    };
  }

  reset(): void { this.history.clear(); this.globalRecent = []; }
}
