/**
 * Cheap Options Whale Hunter — orchestration.
 *
 * Feeds: chain snapshots (all tracked contracts), trades + quotes (for the
 * candidates the poller selects), underlying context from the equity engine.
 * Produces ranked rows with every score, its explanation, the activity phase
 * and the hunter lifecycle state. Never fabricates contracts or activity.
 */
import { ContractState, isValidMultiplier } from "./contractState";
import { daysToExpiration } from "./occ";
import { computeContractMetrics, type ContractMetrics } from "./metrics";
import { StateMachine, ACTIVITY_TRANSITIONS, HUNTER_TRANSITIONS, type ActivityPhase, type HunterState, type Transition } from "./lifecycle";
import {
  accelerationScore, contractQuality, earlyScore, explain, explosionScore, lotteryClass, riskLevel, trapScore, underlyingConfirmation, whaleScore,
  DEFAULT_EARLY_WEIGHTS, DEFAULT_WHALE_WEIGHTS, assertWeightsSum100,
  type AccelerationResult, type EarlyWeights, type LotteryClass, type RiskLevel, type Scored, type TrapResult, type UnderlyingConfirmation, type WhaleWeights,
} from "./scoring";
import { configForMode, evaluateEligibility, inScanUniverse, priceBucket, type Eligibility, type HunterConfig, type PriceBucketId } from "./scanner";
import { multiStrikeFootprint, expirationClusters, type ExpirationCluster, type FootprintInput, type StrikeFootprint } from "./footprint";
import { computeDataConfidence, type DataConfidence } from "@/lib/marketdata/dataConfidence";
import type { OptionChainRow, OptionQuote, OptionTrade, OptionsFeedStatus, UnderlyingContext, OptionContractRef } from "./types";

export interface HunterRow {
  contract: OptionContractRef;
  metrics: ContractMetrics;
  bucket: PriceBucketId | null;
  whale: Scored;
  early: Scored;
  acceleration: AccelerationResult;
  quality: Scored;
  trap: TrapResult;
  explosion: Scored;
  lottery: { cls: LotteryClass; factors: string[] };
  confirmation: UnderlyingConfirmation;
  risk: { level: RiskLevel; reasons: string[] };
  dataConfidence: DataConfidence;
  phase: ActivityPhase;
  lifecycle: HunterState;
  lifecycleSince: number;
  lastTransition: Transition<HunterState> | null;
  phaseTransition: Transition<ActivityPhase> | null;
  eligibility: Eligibility;
  explanation: { positives: string[]; negatives: string[] };
}

export interface HunterSnapshot {
  timestamp: number;
  feed: OptionsFeedStatus;
  rows: HunterRow[];
  footprints: StrikeFootprint[];
  expirations: ExpirationCluster[];
  tracked: number;
  noLiveData: boolean;
}

interface Tracked { state: ContractState; phase: StateMachine<ActivityPhase> | null; life: StateMachine<HunterState> }

const NO_FEED: OptionsFeedStatus = { provider: "none", mode: "none", connected: false, tradeLevel: false, quotes: false, greeks: false, lastEventAt: null, latencyMs: null, message: "NO LIVE DATA" };

export class OptionsHunterEngine {
  private config: HunterConfig;
  private whaleWeights: WhaleWeights = { ...DEFAULT_WHALE_WEIGHTS };
  private earlyWeights: EarlyWeights = { ...DEFAULT_EARLY_WEIGHTS };
  private tracked = new Map<string, Tracked>();
  private underlying = new Map<string, UnderlyingContext>();
  private feed: OptionsFeedStatus = NO_FEED;
  private lastRows: HunterRow[] = [];
  readonly maxTracked: number;

  constructor(config: Partial<HunterConfig> = {}, maxTracked = 1500) {
    this.config = configForMode(config.mode ?? "balanced", config);
    this.maxTracked = maxTracked;
  }

  setConfig(config: Partial<HunterConfig>): void {
    this.config = configForMode(config.mode ?? this.config.mode, { ...this.config, ...config });
  }
  getConfig(): HunterConfig { return this.config; }

  setWeights(whale?: WhaleWeights, early?: EarlyWeights): void {
    if (whale) { assertWeightsSum100(whale, "Whale Score"); this.whaleWeights = { ...whale }; }
    if (early) { assertWeightsSum100(early, "Early Score"); this.earlyWeights = { ...early }; }
  }

  setFeedStatus(status: OptionsFeedStatus): void { this.feed = status; }
  setUnderlying(ctx: UnderlyingContext): void { this.underlying.set(ctx.symbol.toUpperCase(), ctx); }

  private get(id: string): Tracked | undefined { return this.tracked.get(id); }

  ingestChain(rows: OptionChainRow[], now: number): { tracked: number; skipped: number } {
    let skipped = 0;
    const perUnd = new Map<string, number>();
    for (const x of this.tracked.values()) perUnd.set(x.state.contract.underlying, (perUnd.get(x.state.contract.underlying) ?? 0) + 1);
    const undCap = Math.max(150, Math.floor(this.maxTracked / 4));
    for (const row of rows) {
      const id = row.contract.id;
      let t = this.get(id);
      if (!t) {
        const price = row.lastTrade?.price ?? (row.quote && row.quote.ask > 0 ? (row.quote.bid + row.quote.ask) / 2 : null);
        const dte = daysToExpiration(row.contract.expiration, now);
        if (!isValidMultiplier(row.contract.multiplier) || !inScanUniverse(price, dte, row.contract.right, this.config) || this.tracked.size >= this.maxTracked) { skipped++; continue; }
        // v4.25 fairness: one underlying (SPY/QQQ with daily expirations) may not take more than a
        // quarter of all tracking slots, so later symbols in the watchlist are never starved.
        const und = row.contract.underlying;
        if ((perUnd.get(und) ?? 0) >= undCap) { skipped++; continue; }
        perUnd.set(und, (perUnd.get(und) ?? 0) + 1);
        const state = new ContractState(row.contract, now);
        t = { state, phase: null, life: new StateMachine<HunterState>(HUNTER_TRANSITIONS, "DISCOVERED", now) };
        this.tracked.set(id, t);
      }
      t.state.ingestChainRow(row);
    }
    return { tracked: this.tracked.size, skipped };
  }

  ingestTrade(trade: OptionTrade): boolean {
    const t = this.get(trade.contractId);
    return t ? t.state.ingestTrade(trade).accepted : false;
  }

  ingestQuote(q: OptionQuote): boolean {
    const t = this.get(q.contractId);
    return t ? t.state.ingestQuote(q) : false;
  }

  /** Contracts worth polling at trade level: currently unusual or highest-scoring. */
  tradePollCandidates(limit: number): string[] {
    return [...this.lastRows]
      .filter((r) => r.lifecycle !== "ARCHIVED" && r.lifecycle !== "INVALIDATED")
      .sort((a, b) => Number(b.metrics.isUnusual) - Number(a.metrics.isUnusual) || b.early.score + b.whale.score - (a.early.score + a.whale.score))
      .slice(0, limit)
      .map((r) => r.contract.id);
  }

  trackedIds(): string[] { return [...this.tracked.keys()]; }

  contractState(id: string): ContractState | undefined { return this.tracked.get(id)?.state; }

  evaluate(now: number): HunterSnapshot {
    const rows: HunterRow[] = [];
    const cfg = this.config;
    for (const [id, t] of this.tracked) {
      const s = t.state;
      if (s.dte(now) < -1) { this.tracked.delete(id); continue; } // expired
      const ctx = this.underlying.get(s.contract.underlying) ?? null;
      // Data clock: with a delayed trade feed, evaluate trade-level contracts where their data actually is.
      const lag = this.feed.tradeLagMs ?? 0;
      const evalAt = s.tradeLevel && lag > 0 ? now - lag : now;
      const m = computeContractMetrics(s, evalAt, ctx, { unusualVolumeRatio: cfg.unusualVolumeRatio, minUnusualVolume: cfg.minUnusualVolume });
      const right = s.contract.right;
      const uc = underlyingConfirmation(m, right);
      const accel = accelerationScore(m);

      // ── Activity phase (Dormant Awakening machine) ──
      if (!t.phase) t.phase = new StateMachine<ActivityPhase>(ACTIVITY_TRANSITIONS, m.isDormantBaseline && !m.isUnusual ? "DORMANT" : "ACTIVE", now);
      const ph = t.phase;
      const peakGain = s.firstUnusualPrice && s.peakSinceUnusual ? (s.peakSinceUnusual / s.firstUnusualPrice - 1) * 100 : 0;
      const w5 = m.windows[300];
      const fading = w5.volume < w5.prevVolume * 0.6;
      const exhaustion = peakGain >= 50 && (m.drawdownFromPeakPct ?? 0) <= -30 && fading;
      let desiredPhase: ActivityPhase;
      if (exhaustion) desiredPhase = "EXHAUSTION";
      else if ((m.priceChangeSinceUnusualPct ?? 0) >= 100 && m.volumeRatio5m >= 2) desiredPhase = "EXPLOSION";
      else if (m.isUnusual && accel.flags.some((f) => f === "ACTIVITY ACCELERATION" || f === "PREMIUM ACCELERATION")) desiredPhase = ph.state === "DORMANT" ? "AWAKENING" : "ACCELERATING";
      else if (m.isUnusual) desiredPhase = ph.state === "DORMANT" || (ph.state === "AWAKENING" && now - ph.since < 5 * 60_000) ? "AWAKENING" : "ACTIVE";
      else if (["ACCELERATING", "EXPLOSION", "ACTIVE"].includes(ph.state) && fading && s.firstUnusualAt !== null) desiredPhase = "COOLING";
      else if (m.isDormantBaseline && (ph.state === "AWAKENING" || ph.state === "COOLING" || ph.state === "EXHAUSTION" || ph.state === "DORMANT")) desiredPhase = "DORMANT";
      else desiredPhase = ph.state === "COOLING" && !fading ? "ACTIVE" : ph.state;
      const phaseTransition = ph.stepToward(desiredPhase, now, `desired ${desiredPhase}`);
      const awakeAt = ph.timeIn("AWAKENING");
      const passedAwakening = awakeAt !== null && now - awakeAt <= 2 * 3600_000;

      const whale = whaleScore(m, right, this.whaleWeights);
      const early = earlyScore(m, right, { passedAwakening, exhaustion: ph.state === "EXHAUSTION" || exhaustion, uc, accel }, this.earlyWeights);
      const quality = contractQuality(m);
      const trap = trapScore(m, right, uc);
      const lottery = lotteryClass(m, uc);
      const explosion = explosionScore(m, { whale: whale.score, early: early.score, accel, uc, trap, passedAwakening });

      // ── Data confidence ──
      const tradeAge = s.lastUpdateAt ? now - s.lastUpdateAt : undefined;
      const dataConfidence = computeDataConfidence({
        mode: this.feed.mode === "none" ? "none" : this.feed.mode,
        coverage: this.feed.connected ? "consolidated" : "unknown",
        quoteAgeMs: m.quoteAgeMs ?? undefined,
        tradeAgeMs: tradeAge,
        classificationQuality: m.tradeLevel ? Math.max(0.35, m.quoteClassifiedShare15m) : 0.3,
        sideCoverage: m.tradeLevel ? Math.max(m.quoteClassifiedShare15m, 0.5) : 0,
        spreadPct: m.spreadPct ?? undefined,
        completeness: s.stats.trades + s.stats.invalid > 0 ? s.stats.trades / (s.stats.trades + s.stats.invalid) : 1,
        latencyMs: this.feed.latencyMs ?? undefined,
      });
      if (!m.tradeLevel && dataConfidence.score > 60) {
        dataConfidence.score = 60;
        dataConfidence.caps.push("Snapshot-only options data (no trade prints)");
      }
      const risk = riskLevel(m, quality.score, trap, dataConfidence.score);

      // ── Hunter lifecycle ──
      const strongUc = uc.level === "Strong Confirmation" || uc.level === "Moderate Confirmation";
      let desired: HunterState;
      if (trap.score >= 70 || (ph.state === "EXHAUSTION" && (m.drawdownFromPeakPct ?? 0) <= -50) || s.dte(now) < 0) desired = "INVALIDATED";
      else if (ph.state === "EXHAUSTION") desired = "EXHAUSTION";
      else if (ph.state === "COOLING") desired = "COOLING";
      else if (ph.state === "EXPLOSION") desired = (m.priceChangeSinceUnusualPct ?? 0) >= 200 ? "EXTENDED" : "EXPLOSION";
      else if (whale.score >= 75 && early.score >= 70 && strongUc && accel.flags.length > 0) desired = "CONFIRMED";
      else if (accel.flags.length > 0 && whale.score >= 50) desired = "ACCELERATING";
      else if (whale.score >= 60 && early.score >= 60) desired = "EARLY WHALE";
      else if (ph.state === "AWAKENING") desired = "AWAKENING";
      else if (m.isUnusual || whale.score >= 30) desired = "WATCHING";
      else desired = t.life.state === "DISCOVERED" ? "DISCOVERED" : t.life.state;
      if (t.life.state === "INVALIDATED" && now - t.life.since > 30 * 60_000) desired = "ARCHIVED";
      // Only allowed edges are taken (see HUNTER_TRANSITIONS); unreachable targets leave the state unchanged.
      const before = t.life.history.length;
      t.life.stepToward(desired, now, `whale ${whale.score} · early ${early.score} · phase ${ph.state}`);
      const lastTransition = t.life.history.length > before ? t.life.history[t.life.history.length - 1] : null;

      const eligibility = evaluateEligibility({
        right, premium: m.premium, dte: m.dte, dayVolume: m.dayVolume, openInterest: m.openInterest, spreadPct: m.spreadPct,
        hasBid: m.hasBid, delta: m.delta, iv: m.iv, whale: whale.score, early: early.score, quality: quality.score,
        trapLevel: trap.level, lottery: lottery.cls, underlyingConfirmed: strongUc,
      }, cfg);
      const extraNeg = [...trap.triggers.map((x) => `Trap: ${x}`), ...lottery.factors.map((x) => `Lottery: ${x}`)];
      if (m.openInterest !== null) extraNeg.push("OI is end-of-prior-day data");
      const cat = m.underlying?.catalyst;
      if (cat?.recent) extraNeg.unshift(`News (${cat.categoryAr ?? "general"}, ${cat.tone}) ${cat.ageHours !== null ? cat.ageHours.toFixed(1) + "h ago" : ""}: ${cat.title ?? ""}`.trim());
      const explanation = explain([early, whale, accel, quality], extraNeg);
      if (m.isUnusual && m.underlying?.catalyst && !m.underlying.catalyst.recent) explanation.positives.unshift("No recent headline — activity precedes any published news");

      rows.push({
        contract: s.contract, metrics: m, bucket: priceBucket(m.premium), whale, early, acceleration: accel, quality, trap, explosion, lottery,
        confirmation: uc, risk, dataConfidence, phase: ph.state, lifecycle: t.life.state, lifecycleSince: t.life.since,
        lastTransition, phaseTransition, eligibility, explanation,
      });
    }
    rows.sort((a, b) => b.early.score - a.early.score || b.whale.score - a.whale.score);
    this.lastRows = rows;

    const fp: FootprintInput[] = rows.map((r) => ({
      id: r.contract.id, underlying: r.contract.underlying, right: r.contract.right, strike: r.contract.strike, expiration: r.contract.expiration,
      recentVolume: r.metrics.windows[900].volume, priorVolume: r.metrics.windows[900].prevVolume, premium: r.metrics.premium ?? 0,
      whale: r.whale.score, volumeRatio: r.metrics.volumeRatio15m,
    }));
    return {
      timestamp: now, feed: this.feed, rows,
      footprints: multiStrikeFootprint(fp, cfg.unusualVolumeRatio).filter((f) => f.totalVolume > 0),
      expirations: expirationClusters(fp, cfg.unusualVolumeRatio).filter((e) => e.byExpiration.some((x) => x.volume > 0)),
      tracked: this.tracked.size,
      noLiveData: this.feed.mode === "none" || !this.feed.connected,
    };
  }

  reset(): void {
    this.tracked.clear();
    this.underlying.clear();
    this.lastRows = [];
  }
}
