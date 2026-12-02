/**
 * Contract metrics + detectors: Whale events, Microburst, Premium Flow,
 * Acceleration inputs and the activity-phase signal for Dormant Awakening.
 * Pure functions over a ContractState snapshot — no scoring here.
 */
import { ContractState, OPTION_WINDOWS_SEC, type OptWindow } from "./contractState";
import type { UnderlyingContext } from "./types";

export interface MicroburstResult {
  score: number; // 0..100
  bestWindowSec: number | null;
  volumeSpike: number;
  tradeSpike: number;
  premiumSpike: number;
  largeSpike: number;
  buySideSpike: number;
  priceAccelerationPct: number;
  quoteChanges: number;
  isBurst: boolean;
}

export type WhaleEventType =
  | "SINGLE_LARGE_PRINT" | "REPEATED_LARGE_PRINTS" | "LARGE_TRADE_CLUSTER" | "RAPID_EXECUTION_CLUSTER"
  | "REPEATED_SAME_CONTRACT" | "UNUSUAL_PREMIUM_FLOW";

export interface PremiumFlow {
  total15m: number;
  buy15m: number;
  sell15m: number;
  net15m: number;
  perSecond60: number;
  perMinute5m: number;
  /** (premium/s last 60s) − (premium/s previous 60s), per second. */
  acceleration: number;
  /** last-5m premium vs contract's baseline premium for 5m. */
  anomaly: number;
  cluster: boolean;
}

export interface ContractMetrics {
  id: string;
  now: number;
  dte: number;
  premium: number | null;
  bid: number | null;
  ask: number | null;
  mid: number | null;
  spreadPct: number | null;
  hasBid: boolean;
  quoteAgeMs: number | null;
  dayVolume: number | null;
  openInterest: number | null;
  volOi: number | null;
  iv: number | null;
  ivChangePct: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  underlyingPrice: number | null;
  /** Positive = out of the money, in % of underlying. */
  otmPct: number | null;
  tradeLevel: boolean;
  windows: Record<number, OptWindow>;
  baselineVolPerMin: number;
  baselineTradesPerMin: number;
  benchmarkWarm: boolean;
  volumeRatio1m: number;
  volumeRatio5m: number;
  volumeRatio15m: number;
  tradeRatio5m: number;
  largeTrades15m: number;
  largeBuys15m: number;
  maxRelToMedian15m: number;
  largestPrintPremium15m: number;
  repeatedLargeBuyRun: number;
  clusterCount60s: number;
  rapidExecution: boolean;
  askSideShare15m: number | null;
  quoteClassifiedShare15m: number;
  premiumFlow: PremiumFlow;
  microburst: MicroburstResult;
  whaleEvents: WhaleEventType[];
  priceChange5mPct: number | null;
  priceChange15mPct: number | null;
  priceChange60mPct: number | null;
  priceChangeSinceUnusualPct: number | null;
  drawdownFromPeakPct: number | null;
  spread15mAgoPct: number | null;
  spreadImprovement: number | null;
  minutesSinceUnusual: number | null;
  isUnusual: boolean;
  isDormantBaseline: boolean;
  underlying: UnderlyingContext | null;
}

export interface MetricsOptions {
  unusualVolumeRatio: number;
  minUnusualVolume: number;
  dormantVolPerMin: number;
}

export const DEFAULT_METRICS_OPTIONS: MetricsOptions = { unusualVolumeRatio: 3, minUnusualVolume: 20, dormantVolPerMin: 1 };

const pct = (a: number | null, b: number | null) => (a !== null && b !== null && b > 0 ? (a / b - 1) * 100 : null);
const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
/** log2-scaled spike → 0..100 where 2× ≈ 25, 4× ≈ 50, 16× ≈ 100. */
const spikeScore = (ratio: number) => (ratio > 1 ? clamp(Math.log2(ratio) * 25) : 0);

export function computeMicroburst(state: ContractState, now: number, windows: Record<number, OptWindow>, baseVol: number, baseTrades: number, minVolume: number): MicroburstResult {
  let best: MicroburstResult = { score: 0, bestWindowSec: null, volumeSpike: 0, tradeSpike: 0, premiumSpike: 0, largeSpike: 0, buySideSpike: 0, priceAccelerationPct: 0, quoteChanges: 0, isBurst: false };
  const tradeLevel = state.tradeLevel;
  for (const sec of [5, 15, 30, 60, 180, 300]) {
    const w = windows[sec];
    if (!w) continue;
    const minutes = sec / 60;
    const expectedVol = Math.max(baseVol * minutes, 1e-6);
    const volumeSpike = w.volume / expectedVol;
    const tradeSpike = tradeLevel ? w.trades / Math.max(baseTrades * minutes, 1e-6) : 0;
    const prevPremRate = w.prevPremium > 0 ? w.prevPremium : 0;
    const premiumSpike = prevPremRate > 0 ? w.premium / prevPremRate : w.premium > 0 ? volumeSpike : 0;
    const largeSpike = w.large - w.prevLarge;
    const buySideSpike = w.buyVolume - w.prevBuyVolume;
    // Absolute floor: a single 1-lot cannot be a burst, however dormant the contract.
    const enough = w.volume >= Math.max(5, minVolume * Math.min(1, sec / 300)) && (!tradeLevel || w.trades >= 3);
    const score = enough
      ? clamp(spikeScore(volumeSpike) * 0.45 + spikeScore(tradeSpike) * 0.2 + spikeScore(premiumSpike) * 0.15 +
          clamp(largeSpike * 20) * 0.1 + clamp((buySideSpike / Math.max(1, w.volume)) * 100) * 0.1)
      : 0;
    if (score > best.score) {
      const p0 = state.priceAt(now - sec * 1000), p1 = state.currentPrice();
      best = {
        score: Math.round(score), bestWindowSec: sec, volumeSpike, tradeSpike, premiumSpike, largeSpike, buySideSpike,
        priceAccelerationPct: pct(p1, p0) ?? 0, quoteChanges: 0, isBurst: score >= 50,
      };
    }
  }
  return best;
}

export function computeContractMetrics(
  state: ContractState,
  now: number,
  underlying: UnderlyingContext | null,
  options: Partial<MetricsOptions> = {},
): ContractMetrics {
  const cfg = { ...DEFAULT_METRICS_OPTIONS, ...options };
  const c = state.contract;
  const chain = state.latestChain;
  const q = state.latestQuote;
  const windows: Record<number, OptWindow> = {};
  for (const sec of OPTION_WINDOWS_SEC) windows[sec] = state.window(sec, now);
  const base = state.baselinePerMinute(now);
  const premium = state.currentPrice();
  const mid = q && q.ask > 0 ? (q.bid + q.ask) / 2 : null;
  const spreadPct = q && mid && mid > 0 ? ((q.ask - q.bid) / mid) * 100 : null;
  const uPrice = underlying?.price ?? chain?.underlyingPrice ?? null;
  const otmPct = uPrice && uPrice > 0 ? (c.right === "call" ? (c.strike / uPrice - 1) * 100 : (1 - c.strike / uPrice) * 100) : null;
  const oi = chain?.openInterest ?? null;
  const dayVolume = chain?.dayVolume ?? null;
  const iv = state.currentIv();
  const iv30 = state.ivAt(now - 30 * 60_000) ?? state.ivAt(state.firstSeenAt + 1);

  const recent15 = state.recentEvents(now - 15 * 60_000).filter((e) => e.t <= now);
  const large15 = recent15.filter((e) => e.large);
  let run = 0, bestRun = 0;
  for (const e of recent15) {
    if (e.large && e.side === "buy") { run++; bestRun = Math.max(bestRun, run); }
    else if (e.large) run = 0;
  }
  const last60 = recent15.filter((e) => e.t > now - 60_000);
  const clusterCount60s = last60.filter((e) => e.large).length;
  let rapid = false;
  const tr15 = recent15.filter((e) => e.fromTrades);
  for (let i = 4; i < tr15.length; i++) if (tr15[i].t - tr15[i - 4].t <= 5_000) { rapid = true; break; }
  const quoteClassified = recent15.filter((e) => e.method === "quote");
  const qVol = quoteClassified.reduce((s, e) => s + e.size, 0);
  const askVol = quoteClassified.filter((e) => e.side === "buy").reduce((s, e) => s + e.size, 0);
  const totalVol15 = recent15.reduce((s, e) => s + e.size, 0);

  const w60 = windows[60], w300 = windows[300], w900 = windows[900];
  const premiumBase5m = base.volume * 5 * (premium ?? 0) * state.multiplier;
  const premiumFlow: PremiumFlow = {
    total15m: w900.premium,
    buy15m: w900.buyPremium,
    sell15m: w900.sellPremium,
    net15m: w900.buyPremium - w900.sellPremium,
    perSecond60: w60.premium / 60,
    perMinute5m: w300.premium / 5,
    acceleration: (w60.premium - w60.prevPremium) / 60,
    anomaly: premiumBase5m > 0 ? w300.premium / premiumBase5m : 0,
    cluster: clusterCount60s >= 3,
  };

  const volumeRatio = (w: OptWindow, minutes: number) => w.volume / Math.max(base.volume * minutes, 1e-6);
  const volumeRatio5m = volumeRatio(w300, 5);
  const isUnusual = w300.volume >= cfg.minUnusualVolume && volumeRatio5m >= cfg.unusualVolumeRatio;
  if (isUnusual) state.markUnusual(now);
  const microburst = computeMicroburst(state, now, windows, base.volume, base.trades, cfg.minUnusualVolume);

  const whaleEvents: WhaleEventType[] = [];
  if (state.tradeLevel) {
    if (large15.length === 1) whaleEvents.push("SINGLE_LARGE_PRINT");
    if (large15.length >= 2) whaleEvents.push("REPEATED_LARGE_PRINTS");
    if (clusterCount60s >= 3) whaleEvents.push("LARGE_TRADE_CLUSTER");
    if (rapid) whaleEvents.push("RAPID_EXECUTION_CLUSTER");
    if (tr15.length >= 10 && windows[900].trades >= 2 * Math.max(1, windows[900].prevTrades)) whaleEvents.push("REPEATED_SAME_CONTRACT");
  }
  if (premiumFlow.anomaly >= 4 && w300.premium > 0) whaleEvents.push("UNUSUAL_PREMIUM_FLOW");

  const p = premium;
  const spreadThen = state.spreadPctAt(now - 15 * 60_000);
  const priceSinceUnusual = state.firstUnusualPrice !== null ? pct(p, state.firstUnusualPrice) : null;
  return {
    id: c.id, now, dte: state.dte(now), premium: p,
    bid: q ? q.bid : null, ask: q ? q.ask : null, mid, spreadPct, hasBid: !!q && q.bid > 0,
    quoteAgeMs: q ? Math.max(0, now - q.timestamp) : null,
    dayVolume, openInterest: oi, volOi: oi && oi > 0 && dayVolume !== null ? dayVolume / oi : null,
    iv, ivChangePct: pct(iv, iv30),
    delta: chain?.greeks.delta ?? null, gamma: chain?.greeks.gamma ?? null, theta: chain?.greeks.theta ?? null, vega: chain?.greeks.vega ?? null,
    underlyingPrice: uPrice, otmPct,
    tradeLevel: state.tradeLevel, windows,
    baselineVolPerMin: base.volume, baselineTradesPerMin: base.trades, benchmarkWarm: base.warm,
    volumeRatio1m: volumeRatio(w60, 1), volumeRatio5m, volumeRatio15m: volumeRatio(w900, 15),
    tradeRatio5m: state.tradeLevel ? w300.trades / Math.max(base.trades * 5, 1e-6) : 0,
    largeTrades15m: large15.length, largeBuys15m: large15.filter((e) => e.side === "buy").length,
    maxRelToMedian15m: large15.reduce((m, e) => Math.max(m, e.relToMedian), 0),
    largestPrintPremium15m: tr15.reduce((m, e) => Math.max(m, e.premium), 0),
    repeatedLargeBuyRun: bestRun, clusterCount60s, rapidExecution: rapid,
    askSideShare15m: qVol > 0 ? askVol / qVol : null,
    quoteClassifiedShare15m: totalVol15 > 0 ? qVol / totalVol15 : 0,
    premiumFlow, microburst, whaleEvents,
    priceChange5mPct: pct(p, state.priceAt(now - 5 * 60_000)),
    priceChange15mPct: pct(p, state.priceAt(now - 15 * 60_000)),
    priceChange60mPct: pct(p, state.priceAt(now - 60 * 60_000)),
    priceChangeSinceUnusualPct: priceSinceUnusual,
    drawdownFromPeakPct: state.peakSinceUnusual > 0 && p !== null ? (p / state.peakSinceUnusual - 1) * 100 : null,
    spread15mAgoPct: spreadThen, spreadImprovement: spreadThen !== null && spreadPct !== null ? spreadThen - spreadPct : null,
    minutesSinceUnusual: state.firstUnusualAt !== null ? (now - state.firstUnusualAt) / 60_000 : null,
    isUnusual,
    isDormantBaseline: base.volume <= cfg.dormantVolPerMin,
    underlying,
  };
}
