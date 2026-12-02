// ============================================================
// WATCH SNAPSHOT — Yahoo OHLC → lightweight wave scores for grid
// ============================================================

import { seedBarsToCandles, type SeedBar } from "@/lib/engine/historySeed";
import { detectSmartMoney } from "@/lib/engine/smartMoney";
import { detectCrashCatch } from "@/lib/engine/crashCatch";
import { detectPreWave } from "@/lib/engine/preWave";
import { analyzeWaveVision } from "@/lib/engine/waveVision";
import { calcPivotFromCandles } from "@/lib/engine/pivotLevels";
import { calcTrendOdds } from "@/lib/engine/trendOdds";
import {
  classifyWatchSituation,
  watchStateChips,
  type SituationTone,
} from "@/lib/engine/watchSituation";
import {
  evaluateOpportunity40,
  type AlertState40,
  type Opportunity40Report,
  type ScoreWeights40,
} from "@/lib/engine/opportunity40";
import type { Timeframe } from "@/lib/types/market";
import { WARMUP_TARGET } from "@/lib/store/watchBoardStore";

export interface WatchCardState {
  symbol: string;
  status: "idle" | "loading" | "ready" | "error";
  error?: string;
  price: number | null;
  changePct: number | null;
  /** Session of the displayed price (pre/post = extended hours from the last bar). */
  session?: "pre" | "regular" | "post";
  /** Epoch ms of the displayed price. */
  priceAt?: number | null;
  barCount: number;
  warmupPct: number;
  smartReadiness: number;
  smartSide: "buy" | "sell" | "none";
  smartPhase: string;
  smartArmed: boolean;
  crashRisk: number;
  crashSide: "buy" | "sell" | "none";
  crashArmed: boolean;
  preReadiness: number;
  preSide: "buy" | "sell" | "none";
  preArmed: boolean;
  visionBias: "bullish" | "bearish" | "range";
  visionScore: number;
  pivotBias: "buy" | "sell" | "wait";
  pivotScore: number;
  pivotPp: number | null;
  upProb: number;
  downProb: number;
  chopProb: number;
  trendLean: "up" | "down" | "chop";
  trendLabel: string;
  /** Headline situation: صعود وشيك / هبوط قوي / … */
  situation: string;
  situationPct: number;
  situationTone: SituationTone;
  situationDetail: string;
  /** Compact engine chips for the 20-cell monitor. */
  stateChips: Array<{ key: string; text: string; tone: SituationTone }>;
  /** Stock Order Flow 4.0 Institutional Score, Early Accumulation, Timing & TP1-6 report. */
  radar40?: Opportunity40Report | null;
  summary: string;
  updatedAt: number;
}

export function emptyWatchCard(symbol: string): WatchCardState {
  return {
    symbol,
    status: "idle",
    price: null,
    changePct: null,
    barCount: 0,
    warmupPct: 0,
    smartReadiness: 0,
    smartSide: "none",
    smartPhase: "idle",
    smartArmed: false,
    crashRisk: 0,
    crashSide: "none",
    crashArmed: false,
    preReadiness: 0,
    preSide: "none",
    preArmed: false,
    visionBias: "range",
    visionScore: 0,
    pivotBias: "wait",
    pivotScore: 0,
    pivotPp: null,
    upProb: 33,
    downProb: 33,
    chopProb: 34,
    trendLean: "chop",
    trendLabel: "تذبذب",
    situation: "بانتظار",
    situationPct: 0,
    situationTone: "neutral",
    situationDetail: "بانتظار البيانات…",
    stateChips: [],
    radar40: null,
    summary: "بانتظار البيانات…",
    updatedAt: 0,
  };
}

/** Map app timeframe → Yahoo interval/range. */
export function yahooParamsForTf(tf: Timeframe): { interval: string; range: string; barMs: number } {
  switch (tf) {
    case "1m":
      return { interval: "1m", range: "1d", barMs: 60_000 };
    case "5m":
      return { interval: "5m", range: "5d", barMs: 5 * 60_000 };
    case "15m":
      return { interval: "15m", range: "5d", barMs: 15 * 60_000 };
    case "30m":
      return { interval: "30m", range: "1mo", barMs: 30 * 60_000 };
    case "1h":
      return { interval: "60m", range: "1mo", barMs: 60 * 60_000 };
    case "4h":
      return { interval: "60m", range: "3mo", barMs: 60 * 60_000 };
    case "1d":
      return { interval: "1d", range: "2y", barMs: 86_400_000 };
    default:
      return { interval: "5m", range: "5d", barMs: 5 * 60_000 };
  }
}

export function parseYahooChart(json: unknown): {
  bars: SeedBar[];
  price: number | null;
  previousClose: number | null;
  /** Official session change % from Yahoo when present. */
  changePct: number | null;
  session?: "pre" | "regular" | "post";
  priceAt?: number | null;
} {
  const root = json as {
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          regularMarketPreviousClose?: number;
          regularMarketChangePercent?: number;
          regularMarketTime?: number;
        };
        timestamp?: number[];
        indicators?: { quote?: Array<{ open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }> };
      }>;
    };
  };
  const result = root.chart?.result?.[0];
  if (!result?.timestamp?.length) {
    return { bars: [], price: null, previousClose: null, changePct: null };
  }
  const q = result.indicators?.quote?.[0];
  const bars: SeedBar[] = [];
  for (let i = 0; i < result.timestamp.length; i++) {
    const open = Number(q?.open?.[i]);
    const high = Number(q?.high?.[i]);
    const low = Number(q?.low?.[i]);
    const close = Number(q?.close?.[i]);
    const volume = Number(q?.volume?.[i] ?? 0);
    if (![open, high, low, close].every(Number.isFinite)) continue;
    bars.push({
      time: result.timestamp[i]! * 1000,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }
  const meta = result.meta ?? {};
  const lastBar = bars.at(-1);
  const regTimeMs = meta.regularMarketTime ? meta.regularMarketTime * 1000 : null;
  // Outside regular hours Yahoo's regularMarketPrice is frozen at the last
  // regular close; the chart (includePrePost) keeps printing pre/post bars.
  const extended =
    lastBar != null && regTimeMs != null && meta.regularMarketPrice != null &&
    lastBar.time > regTimeMs + 60_000;
  const price = extended ? lastBar!.close : meta.regularMarketPrice ?? lastBar?.close ?? null;
  const priceAt = extended ? lastBar!.time : regTimeMs ?? lastBar?.time ?? null;
  let session: "pre" | "regular" | "post" = "regular";
  if (extended && lastBar) {
    const et = new Date(lastBar.time).toLocaleString("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit" });
    const [h, m] = et.split(":").map(Number);
    session = (h! * 60 + m!) < 9 * 60 + 30 ? "pre" : "post";
  }

  // Prefer prior *session* close — never chartPreviousClose (can be days back)
  // and never the first bar of a multi-day range (caused fake −27% on NVDA).
  let previousClose: number | null =
    meta.previousClose ?? meta.regularMarketPreviousClose ?? null;
  if (previousClose == null && bars.length >= 2) {
    const last = bars[bars.length - 1]!;
    const day0 = Math.floor(last.time / 86_400_000) * 86_400_000;
    const priorDay = bars.filter((b) => b.time < day0);
    previousClose = priorDay.at(-1)?.close ?? null;
  }

  let changePct: number | null = null;
  if (extended && price != null && meta.regularMarketPrice) {
    // Extended hours: change vs the last regular close.
    changePct = ((price - meta.regularMarketPrice) / meta.regularMarketPrice) * 100;
  } else if (meta.regularMarketChangePercent != null && Number.isFinite(meta.regularMarketChangePercent)) {
    changePct = meta.regularMarketChangePercent;
  }
  if (changePct == null && price != null && previousClose != null && previousClose > 0) {
    changePct = ((price - previousClose) / previousClose) * 100;
  }

  return { bars, price, previousClose, changePct, session, priceAt };
}

export function analyzeWatchBars(
  symbol: string,
  bars: SeedBar[],
  opts: {
    price: number | null;
    previousClose: number | null;
    changePct?: number | null;
    session?: "pre" | "regular" | "post";
    priceAt?: number | null;
    barMs: number;
    tickSize?: number;
    weights?: Partial<ScoreWeights40>;
    prevAlertState?: AlertState40 | null;
    latencyMs?: number | null;
    provider?: string;
    recentErrorCount?: number;
  },
): WatchCardState {
  const seededAll = seedBarsToCandles(bars.slice(0, -1), {
    tickSize: opts.tickSize ?? 0.01,
    timeframeMs: opts.barMs,
  });
  // Cap analysis window; warmup UI never exceeds TARGET/TARGET.
  const seeded = seededAll.slice(-Math.max(WARMUP_TARGET, 220));
  const barCount = Math.min(seededAll.length, WARMUP_TARGET);
  const warmupPct = Math.min(100, Math.round((barCount / WARMUP_TARGET) * 100));
  const price = opts.price ?? seeded.at(-1)?.close ?? null;
  const changePct =
    opts.changePct != null && Number.isFinite(opts.changePct)
      ? opts.changePct
      : price != null && opts.previousClose && opts.previousClose > 0
        ? ((price - opts.previousClose) / opts.previousClose) * 100
        : null;

  if (seeded.length < 16) {
    return {
      ...emptyWatchCard(symbol),
      status: "ready",
      price,
      changePct,
      barCount,
      warmupPct,
      summary: `تسخين ${barCount}/${WARMUP_TARGET}`,
      updatedAt: Date.now(),
    };
  }

  const piv = calcPivotFromCandles(seeded, { price });
  const smart = detectSmartMoney({
    candles: seeded,
    price,
    pivotBias: piv.bias === "wait" ? undefined : piv.bias,
  });
  const crash = detectCrashCatch({ candles: seeded, price });
  const pre = detectPreWave({ candles: seeded, price });
  const vision = analyzeWaveVision(seeded);
  const odds = calcTrendOdds({
    candles: seeded,
    smart,
    pivot: piv,
    vision,
    crash,
    preWave: pre,
  });

  const sitInput = {
    upProb: odds.upProb,
    downProb: odds.downProb,
    chopProb: odds.chopProb,
    trendLean: odds.lean,
    trendConfidence: odds.confidence,
    smartReadiness: smart.readiness,
    smartSide: smart.side,
    smartArmed: smart.armed,
    smartPhase: smart.phase,
    crashRisk: crash.risk,
    crashSide: crash.side,
    crashArmed: crash.armed,
    preReadiness: pre.readiness,
    preSide: pre.side,
    preArmed: pre.armed,
    pivotBias: piv.bias,
    pivotScore: piv.biasScore,
    visionBias: vision.bias,
    visionScore: vision.biasScore,
  };
  const sit = classifyWatchSituation(sitInput);
  const chips = watchStateChips({
    smartReadiness: smart.readiness,
    smartSide: smart.side,
    smartArmed: smart.armed,
    crashRisk: crash.risk,
    crashSide: crash.side,
    preReadiness: pre.readiness,
    preSide: pre.side,
    pivotScore: piv.biasScore,
    pivotBias: piv.bias,
    visionScore: vision.biasScore,
    visionBias: vision.bias,
    upProb: odds.upProb,
    downProb: odds.downProb,
    chopProb: odds.chopProb,
  });

  const radar40 = evaluateOpportunity40(bars, {
    spot: price,
    weights: opts.weights,
    prevAlertState: opts.prevAlertState,
    latencyMs: opts.latencyMs ?? null,
    provider: opts.provider ?? "yahoo-ohlcv",
    recentErrorCount: opts.recentErrorCount ?? 0,
  });

  return {
    symbol,
    status: "ready",
    price,
    changePct,
    barCount,
    warmupPct,
    smartReadiness: smart.readiness,
    smartSide: smart.side,
    smartPhase: smart.phase,
    smartArmed: smart.armed,
    crashRisk: crash.risk,
    crashSide: crash.side,
    crashArmed: crash.armed,
    preReadiness: pre.readiness,
    preSide: pre.side,
    preArmed: pre.armed,
    visionBias: vision.bias,
    visionScore: vision.biasScore,
    pivotBias: piv.bias,
    pivotScore: piv.biasScore,
    pivotPp: piv.pp || null,
    upProb: odds.upProb,
    downProb: odds.downProb,
    chopProb: odds.chopProb,
    trendLean: odds.lean,
    trendLabel: odds.leanLabel,
    situation: sit.label,
    situationPct: sit.pct,
    situationTone: sit.tone,
    situationDetail: sit.detail,
    stateChips: chips,
    radar40,
    summary: sit.detail || odds.summary || smart.summary || piv.summary,
    updatedAt: Date.now(),
  };
}
