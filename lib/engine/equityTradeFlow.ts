/**
 * Equities trade-flow engine (Phase 4.1 → 4.5).
 *
 * - Side attribution: quote-based when a usable quote exists (inline bid/ask on
 *   the print, or a validated quote from the QuoteCache), tick-rule otherwise.
 *   The method is recorded per print; inferred sides are never presented as
 *   exchange-reported aggressor flags.
 * - Multi-window delta, velocity and acceleration via incremental ring buffers.
 * - Relative large-trade detection (percentile / median / minute-volume).
 * - Absorption, accumulation and distribution states with persistence.
 * - Data Confidence score capped by missing or synthetic inputs.
 */
import { classifyTrade, TickRuleClassifier, type ClassificationMethod, type QuoteLocation, type TradeSide } from "@/lib/marketdata/tradeClassifier";
import { MultiWindowFlow, FLOW_WINDOWS_SEC, type FlowWindowStats } from "@/lib/marketdata/multiWindowFlow";
import { RelativeSizeTracker, LargeTradeClusterTracker, type LargeClusterState, type LargeTradeOptions } from "@/lib/marketdata/largeTrades";
import { computeDataConfidence, dataModeFromSource, type DataConfidence, type DataMode, type SourceCoverage } from "@/lib/marketdata/dataConfidence";
import { validateQuote, type QuoteCache } from "@/lib/marketdata/quotes";
import { EquityPressureTracker, type PressureResult } from "@/lib/engine/equityPressure";

export type AggressorSide = TradeSide;
export type SideMethod = ClassificationMethod;

export interface TradePrint {
  symbol: string; timestamp: number; price: number; size: number;
  exchange?: string; bid?: number; ask?: number; source?: string;
  /** Local receive time, used for feed-latency measurement. */
  receivedAt?: number;
  /** Provider sale-condition codes, when supplied. */
  conditions?: Array<string | number>;
}
export interface ClassifiedPrint extends TradePrint {
  side: AggressorSide; sideMethod: SideMethod; sideConfidence: number; notional: number;
  location: QuoteLocation | null; isLarge: boolean; percentileRank: number;
}
export type FlowBurst = "none" | "sudden-activity" | "flow-burst" | "buy-burst" | "sell-burst";

export interface TradeFlowSnapshot {
  symbol: string; timestamp: number; lastPrice: number;
  buyVolume: number; sellVolume: number; unknownVolume: number; neutralVolume: number;
  delta: number; cumulativeDelta: number; buyRatio: number;
  tradeCount: number; tradesPerSecond: number; volumeMultiple: number;
  largeTradeCount: number; largeTradeNotional: number;
  priceChangePct: number; rangePct: number; accumulationScore: number;
  earlyAccumulation: boolean; confidence: number;
  sideCoveragePct: number; source: string;
  /** Phase 4.1 additions */
  dataMode: DataMode;
  dataConfidence: DataConfidence;
  quoteClassifiedPct: number;
  tickClassifiedPct: number;
  rejectedPrints: number;
  /** Phase 4.2 additions — keyed by window seconds (5,15,30,60,180,300,900). */
  windows: Record<number, FlowWindowStats>;
  deltaVelocity: number;
  deltaAcceleration: number;
  imbalance: number;
  burst: FlowBurst;
  /** Phase 4.3 additions */
  largeCluster: LargeClusterState;
  /** Phase 4.4 / 4.5 additions */
  pressure: PressureResult;
  distributionScore: number;
  absorptionScore: number;
  absorptionSide: "buy" | "sell" | "none";
}
export interface TradeFlowOptions {
  windowMs: number; largeTradeLookback: number; largeTradeMultiple: number;
  minTradesForSignal: number; minVolumeMultiple: number;
  coverage: SourceCoverage;
  quoteCache?: QuoteCache;
  largeTrade?: Partial<LargeTradeOptions>;
}
const DEFAULTS: TradeFlowOptions = {
  windowMs: 60_000, largeTradeLookback: 500, largeTradeMultiple: 4,
  minTradesForSignal: 20, minVolumeMultiple: 1.8, coverage: "unknown",
};
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo));

export class EquityTradeFlowEngine {
  private readonly cfg: TradeFlowOptions;
  private prints: ClassifiedPrint[] = [];
  private tick = new TickRuleClassifier();
  private flow = new MultiWindowFlow(FLOW_WINDOWS_SEC);
  private sizes: RelativeSizeTracker;
  private clusters = new LargeTradeClusterTracker(60_000, 3);
  private pressure = new EquityPressureTracker();
  private cumulativeDelta = 0;
  private firstTs: number | null = null;
  private lastTs = 0;
  private accepted = 0;
  private rejected = 0;
  private lastQuote: { ts: number; spreadPct: number; bidSize?: number; askSize?: number } | null = null;
  private latencies: number[] = [];
  private source = "unknown";

  constructor(options: Partial<TradeFlowOptions> = {}) {
    this.cfg = { ...DEFAULTS, ...options };
    this.sizes = new RelativeSizeTracker({ lookback: this.cfg.largeTradeLookback, medianMultiple: this.cfg.largeTradeMultiple, ...this.cfg.largeTrade });
  }

  reset(): void {
    this.prints = []; this.tick.reset(); this.flow.reset(); this.sizes.reset(); this.clusters.reset();
    this.pressure.reset(); this.cumulativeDelta = 0; this.firstTs = null; this.lastTs = 0;
    this.accepted = 0; this.rejected = 0; this.lastQuote = null; this.latencies = []; this.source = "unknown";
  }

  /** Record a print without building a snapshot (use at tick rate; snapshot at UI rate). */
  record(input: TradePrint): ClassifiedPrint {
    if (!input.symbol || !(input.price > 0) || !(input.size > 0) || !Number.isFinite(input.timestamp)) {
      this.rejected++;
      throw new Error("Invalid trade print");
    }
    this.accepted++;
    this.source = input.source ?? this.source;
    if (this.firstTs === null) this.firstTs = input.timestamp;
    this.lastTs = Math.max(this.lastTs, input.timestamp);

    let quote: { bid: number; ask: number } | null = null;
    if (input.bid !== undefined && input.ask !== undefined) {
      const v = validateQuote({ symbol: input.symbol, timestamp: input.timestamp, bid: input.bid, ask: input.ask }, input.timestamp, { maxSpreadPct: Number.POSITIVE_INFINITY });
      if (v.valid && !v.issues.includes("locked")) {
        quote = { bid: input.bid, ask: input.ask };
        this.lastQuote = { ts: input.timestamp, spreadPct: v.spreadPct };
      }
    } else if (this.cfg.quoteCache) {
      const hit = this.cfg.quoteCache.usableAt(input.symbol, input.timestamp);
      if (hit) {
        quote = { bid: hit.quote.bid, ask: hit.quote.ask };
        this.lastQuote = { ts: hit.quote.timestamp, spreadPct: hit.validation.spreadPct, bidSize: hit.quote.bidSize, askSize: hit.quote.askSize };
      }
    }
    const c = classifyTrade(input.price, quote, this.tick);
    const minuteVolume = this.flow.window(60).totalVolume;
    const size = this.sizes.assessAndRecord(input.size, minuteVolume);
    const print: ClassifiedPrint = {
      ...input, side: c.side, sideMethod: c.method, sideConfidence: c.confidence, location: c.location,
      notional: input.price * input.size, isLarge: size.isLarge, percentileRank: size.percentileRank,
    };
    this.flow.add(input.timestamp, c.side, input.size, input.price, size.isLarge);
    if (size.isLarge) this.clusters.add({ timestamp: input.timestamp, size: input.size, price: input.price, side: c.side });
    if (c.side === "buy") this.cumulativeDelta += input.size;
    else if (c.side === "sell") this.cumulativeDelta -= input.size;
    if (input.receivedAt && input.receivedAt >= input.timestamp) {
      this.latencies.push(input.receivedAt - input.timestamp);
      if (this.latencies.length > 50) this.latencies.shift();
    }
    this.prints.push(print);
    const cutoff = input.timestamp - this.cfg.windowMs;
    while (this.prints.length && (this.prints[0].timestamp < cutoff || this.prints.length > 5000)) this.prints.shift();
    return print;
  }

  ingest(input: TradePrint): TradeFlowSnapshot {
    this.record(input);
    return this.snapshot(input.timestamp, input.source ?? this.source);
  }

  recentPrints(): readonly ClassifiedPrint[] {
    return this.prints;
  }

  snapshot(timestamp = this.lastTs || Date.now(), source = this.source): TradeFlowSnapshot {
    const cfg = this.cfg;
    const windows = this.flow.all(timestamp);
    const winSec = Math.max(1, Math.round(cfg.windowMs / 1000));
    const w = windows[winSec] ?? windows[60];
    const w5 = windows[5], w15 = windows[15], w300 = windows[300], w900 = windows[900];
    const historySec = this.firstTs === null ? 0 : (timestamp - this.firstTs) / 1000;
    // Baseline: volume per second over the prior ~14 minutes, excluding the current minute.
    const baselineSec = Math.min(840, historySec - 60);
    const baselineRate = baselineSec >= 120 ? Math.max(0, w900.totalVolume - w.totalVolume) / baselineSec : 0;
    const baselineTradeRate = baselineSec >= 120 ? Math.max(0, w900.trades - w.trades) / baselineSec : 0;
    const volumeMultiple = baselineRate > 0 ? w.volumePerSecond / baselineRate : 0;

    const p = this.prints;
    const total = w.totalVolume;
    const classified = w.buyVolume + w.sellVolume;
    const sideCoveragePct = total > 0 ? (classified / total) * 100 : 0;
    const sidePrints = p.filter((x) => x.side === "buy" || x.side === "sell" || x.side === "neutral");
    const confidence = sidePrints.length ? (sidePrints.reduce((s, x) => s + x.sideConfidence, 0) / sidePrints.length) * 100 : 0;
    const quoteN = p.filter((x) => x.sideMethod === "quote").length;
    const tickN = p.filter((x) => x.sideMethod === "tick").length;
    const largeNotional = p.filter((x) => x.isLarge).reduce((s, x) => s + x.notional, 0);
    const cluster = this.clusters.state(timestamp);

    // Bursts: short window activity vs baseline.
    let burst: FlowBurst = "none";
    const rate5 = w5.tradesPerSecond;
    if (baselineTradeRate > 0 && w5.trades >= 5) {
      const ratio = rate5 / baselineTradeRate;
      const buyShare = w5.buyVolume + w5.sellVolume > 0 ? w5.buyVolume / (w5.buyVolume + w5.sellVolume) : 0.5;
      if (ratio >= 4 && buyShare >= 0.7) burst = "buy-burst";
      else if (ratio >= 4 && buyShare <= 0.3) burst = "sell-burst";
      else if (ratio >= 4) burst = "flow-burst";
      else if (ratio >= 2.5) burst = "sudden-activity";
    }

    const pressure = this.pressure.evaluate({
      timestamp, w15, w60: windows[60], w180: windows[180], volumeMultiple, cluster,
      bidSize: this.lastQuote?.bidSize, askSize: this.lastQuote?.askSize,
    });

    // Legacy accumulation score retained (now multi-factor via pressure tracker).
    const accumulationScore = pressure.accumulation.score;
    const earlyAccumulation = w.trades >= cfg.minTradesForSignal && pressure.accumulation.state !== "NONE" &&
      volumeMultiple >= cfg.minVolumeMultiple && sideCoveragePct >= 50;

    const mode = dataModeFromSource(source);
    const completeness = this.accepted + this.rejected > 0 ? this.accepted / (this.accepted + this.rejected) : 0;
    const latencyMs = this.latencies.length ? [...this.latencies].sort((a, b) => a - b)[this.latencies.length >> 1] : undefined;
    const dataConfidence = computeDataConfidence({
      mode: p.length ? mode : "none",
      coverage: cfg.coverage,
      quoteAgeMs: this.lastQuote ? Math.max(0, timestamp - this.lastQuote.ts) : undefined,
      tradeAgeMs: this.lastTs ? Math.max(0, timestamp - this.lastTs) : undefined,
      classificationQuality: confidence / 100,
      sideCoverage: sideCoveragePct / 100,
      spreadPct: this.lastQuote?.spreadPct,
      completeness,
      latencyMs,
    });

    const absorption = pressure.buyAbsorption.score >= pressure.sellAbsorption.score ? pressure.buyAbsorption : pressure.sellAbsorption;
    const last = p[p.length - 1];
    return {
      symbol: last?.symbol ?? "", timestamp, lastPrice: last?.price ?? 0,
      buyVolume: w.buyVolume, sellVolume: w.sellVolume, unknownVolume: w.unknownVolume, neutralVolume: w.neutralVolume,
      delta: w.delta, cumulativeDelta: this.cumulativeDelta, buyRatio: w.buyRatio,
      tradeCount: w.trades, tradesPerSecond: w.tradesPerSecond, volumeMultiple,
      largeTradeCount: w.largeTrades, largeTradeNotional: largeNotional,
      priceChangePct: w.priceChangePct, rangePct: w.rangePct, accumulationScore, earlyAccumulation,
      confidence, sideCoveragePct, source,
      dataMode: mode, dataConfidence,
      quoteClassifiedPct: p.length ? (quoteN / p.length) * 100 : 0,
      tickClassifiedPct: p.length ? (tickN / p.length) * 100 : 0,
      rejectedPrints: this.rejected,
      windows, deltaVelocity: w.deltaVelocity, deltaAcceleration: w.deltaAcceleration, imbalance: w.imbalance, burst,
      largeCluster: cluster, pressure,
      distributionScore: pressure.distribution.score,
      absorptionScore: absorption.score, absorptionSide: absorption.side,
    };
  }
}

/** 0..100 flow score used by the multi-stock radar (direction-agnostic strength). */
export function equityFlowScore(s: TradeFlowSnapshot): number {
  const imb = Math.abs(s.windows[60]?.imbalance ?? 0);
  const imb5m = Math.abs(s.windows[300]?.imbalance ?? 0);
  return Math.round(clamp(
    clamp(imb / 0.4 * 100) * 0.3 +
    clamp(imb5m / 0.3 * 100) * 0.2 +
    clamp((s.volumeMultiple - 1) / 2 * 100) * 0.25 +
    clamp(s.largeCluster.count / 4 * 100) * 0.15 +
    (s.burst === "none" ? 0 : 100) * 0.1,
  ));
}
