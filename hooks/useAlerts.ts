"use client";

import { useEffect } from "react";
import { useSessionStoreApi } from "@/lib/session/SessionContext";
import { useAlertStore } from "@/lib/store/alertStore";
import { useUIStore } from "@/lib/store/uiStore";
import {
  AlertMonitor,
  cvdDivergence,
  scoreImpulse,
  type AlertSnapshot,
} from "@/lib/engine/alerts";
import { stackedRuns } from "@/lib/engine/imbalance";
import { resampleBars, rollingVolumeZScores } from "@/lib/engine/analytics";
import { detectCrashCatch } from "@/lib/engine/crashCatch";
import { detectPreWave } from "@/lib/engine/preWave";
import { analyzeWaveVision } from "@/lib/engine/waveVision";
import { detectForceFlow } from "@/lib/engine/forceFlow";
import { detectSmartMoney } from "@/lib/engine/smartMoney";
import { calcPivotFromCandles } from "@/lib/engine/pivotLevels";
import { arbitrateWaveCall } from "@/lib/engine/waveArbiter";
import { calcTrendOdds, IDLE_TREND_ODDS } from "@/lib/engine/trendOdds";
import {
  applyQualityGate,
  calcQualityGate,
  engineWeightMap,
  IDLE_QUALITY_GATE,
} from "@/lib/engine/qualityGate";
import {
  engineStatsFromHistory,
  recordSignal,
  resolveOpenSignals,
} from "@/lib/engine/signalOutcomes";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { candlesNearPrice } from "@/lib/engine/candleSanity";
import { notify, playChime, playStrongChime, unlockAudio } from "@/lib/alerts/delivery";
import type { NormalizedLiquidation, NormalizedTrade } from "@/lib/types/market";
import type { MicroEvent } from "@/lib/engine/microstructure";
import type { TerminalStore } from "@/lib/store/terminalStore";

const EVALUATE_MS = 250;
const Z_BAR_SECONDS = 5;
const Z_WINDOW = 20;
const FLOW_WINDOW_BARS = 45;
const CVD_TREND_BARS = 900;
const VELOCITY_BARS = 10;

function playMaybeStrong(tone: "buy" | "sell" | "warn" | "neutral", strong: boolean) {
  if (strong) playStrongChime(tone === "buy" || tone === "sell" ? tone : "warn");
  else playChime(tone);
}

export function useAlerts() {
  const store = useSessionStoreApi();

  useEffect(() => {
    const monitor = new AlertMonitor();
    let lastTrade: NormalizedTrade | undefined;
    let lastLiquidation: NormalizedLiquidation | undefined;
    let lastMicro: MicroEvent | undefined;
    let sessionStart: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastPreKey = "";
    let lastCrashKey = "";
    let lastSmartKey = "";
    let lastArbKey = "";

    const newTrades = (s: TerminalStore): NormalizedTrade[] => {
      const out: NormalizedTrade[] = [];
      for (const t of s.recentTrades) {
        if (lastTrade && t.id === lastTrade.id && t.timestamp === lastTrade.timestamp) break;
        out.push(t);
      }
      lastTrade = s.recentTrades[0] ?? lastTrade;
      return out;
    };

    const newLiquidations = (s: TerminalStore): NormalizedLiquidation[] => {
      const list = s.liquidations;
      const index = lastLiquidation ? list.lastIndexOf(lastLiquidation) : -1;
      lastLiquidation = list[list.length - 1] ?? lastLiquidation;
      return list.slice(index + 1);
    };

    const evaluate = () => {
      timer = null;
      const s = store.getState();
      const start = s.session?.startTime ?? null;
      if (start !== sessionStart) {
        sessionStart = start;
        monitor.reset();
        lastPreKey = "";
        lastCrashKey = "";
        lastSmartKey = "";
        lastArbKey = "";
        useAlertStore.getState().setLiveSignal(monitor.liveSignal);
        useAlertStore.getState().setLiveSwingSignal(monitor.liveSwingSignal);
        useAlertStore.getState().setLiveTrendOdds(IDLE_TREND_ODDS);
        useAlertStore.getState().setLiveQualityGate(IDLE_QUALITY_GATE);
        lastTrade = s.recentTrades[0];
        lastLiquidation = s.liquidations[s.liquidations.length - 1];
        lastMicro = s.microEvents[s.microEvents.length - 1];
        return;
      }
      if (!s.session) return;

      const { settings } = useAlertStore.getState();
      const anyRule = Object.values(settings.rules).some(Boolean);
      const ind = useUIStore.getState().indicators;
      const price = s.ticker?.price ?? s.session.last;
      const decimals = priceDecimals(s.tickSize, price);
      const bars = s.flowBars;

      let volumeZ: AlertSnapshot["volumeZ"] = null;
      if (bars.length > Z_BAR_SECONDS * (Z_WINDOW + 1)) {
        const resampled = resampleBars(bars.slice(-Z_BAR_SECONDS * (Z_WINDOW + 3)), Z_BAR_SECONDS);
        const lastFlow = bars[bars.length - 1];
        const complete =
          (lastFlow.time + 1000) % (Z_BAR_SECONDS * 1000) === 0 ? resampled : resampled.slice(0, -1);
        const z = rollingVolumeZScores(complete, Z_WINDOW).at(-1);
        if (z && z.z !== null) volumeZ = { z: z.z, time: complete[complete.length - 1]!.time };
      }

      const window = bars.slice(-FLOW_WINDOW_BARS);
      let buyVol = 0;
      let sellVol = 0;
      for (const bar of window) {
        buyVol += bar.buyVolume;
        sellVol += bar.sellVolume;
      }
      const flowVol = buyVol + sellVol;
      const flowDelta = buyVol - sellVol;
      const buyShare = flowVol > 0 ? buyVol / flowVol : 0.5;

      // Prior window for delta acceleration
      const prior = bars.slice(-FLOW_WINDOW_BARS * 2, -FLOW_WINDOW_BARS);
      let priorBuy = 0;
      let priorSell = 0;
      for (const bar of prior) {
        priorBuy += bar.buyVolume;
        priorSell += bar.sellVolume;
      }
      const deltaAccel = flowDelta - (priorBuy - priorSell);

      // Price velocity in bps over ~10s
      let priceVelocityBps = 0;
      if (bars.length >= VELOCITY_BARS + 1) {
        const a = bars[bars.length - 1 - VELOCITY_BARS]!;
        const b = bars[bars.length - 1]!;
        if (a.close > 0) priceVelocityBps = ((b.close - a.close) / a.close) * 10_000;
      }

      // Range expansion vs recent ATR proxy from flow bars
      let rangeExpansion = 1;
      if (bars.length >= 20) {
        const recent = bars.slice(-20);
        const avgRange =
          recent.slice(0, -1).reduce((sum, b) => sum + Math.abs(b.high - b.low), 0) /
          Math.max(1, recent.length - 1);
        const lastRange = Math.abs(recent[recent.length - 1]!.high - recent[recent.length - 1]!.low);
        rangeExpansion = avgRange > 0 ? lastRange / avgRange : 1;
      }

      const sessionVol = s.session.buyVolume + s.session.sellVolume;
      const sessionDelta = s.session.buyVolume - s.session.sellVolume;
      const sessionBuyShare = sessionVol > 0 ? s.session.buyVolume / sessionVol : 0.5;

      let cvdTrend = 0;
      if (bars.length > 60) {
        const from = bars[Math.max(0, bars.length - CVD_TREND_BARS)]!;
        const to = bars[bars.length - 1]!;
        cvdTrend = to.cvd - from.cvd;
      }

      const candle = s.currentCandle;
      const snapshot: AlertSnapshot = {
        now: s.replay ? s.marketClock : Date.now(),
        price,
        vwap: s.session.vwap || null,
        vah: s.volumeProfile && s.volumeProfile.levels.length > 2 ? s.volumeProfile.vah : null,
        val: s.volumeProfile && s.volumeProfile.levels.length > 2 ? s.volumeProfile.val : null,
        sessionOpen: s.session.open || null,
        sessionTrades: s.session.trades,
        averagePrint: s.session.trades ? s.session.volume / s.session.trades : 0,
        flowDelta,
        buyShare,
        sessionDelta,
        sessionBuyShare,
        cvdTrend,
        priceVelocityBps,
        rangeExpansion,
        deltaAccel,
        volumeZ,
        stacked: candle
          ? { candleOpen: candle.openTime, runs: stackedRuns(candle, ind.imbalanceRatio, ind.stackedLevels) }
          : null,
        divergence: cvdDivergence(bars, s.tickSize),
        newTrades: newTrades(s),
        newLiquidations: newLiquidations(s),
        newMicro: (() => {
          const list = s.microEvents;
          const index = lastMicro ? list.lastIndexOf(lastMicro) : -1;
          lastMicro = list[list.length - 1] ?? lastMicro;
          return list.slice(index + 1);
        })(),
        format: (p) => formatPriceValue(p, decimals),
      };

      const events = monitor.evaluate(snapshot, settings);
      useAlertStore.getState().setLiveSignal(monitor.liveSignal);
      useAlertStore.getState().setLiveSwingSignal(monitor.liveSwingSignal);

      // Wave engines on footprint candles (+ live candle)
      // Only candles consistent with the live price (protects against another symbol's history).
      const analysisCandles = candlesNearPrice(candle ? [...s.candles, candle] : s.candles, price);
      const livePreWave = detectPreWave({
        candles: analysisCandles,
        flowBars: bars,
        price,
      });
      const liveCrash = detectCrashCatch({
        candles: analysisCandles,
        price,
        vwap: snapshot.vwap,
      });
      const liveVision = analyzeWaveVision(analysisCandles, { period: 40, price: price });
      const liveForce = detectForceFlow({
        liquidations: s.liquidations,
        oiHistory: s.oiHistory,
        flowBars: bars,
        price,
        fundingRate: s.derivatives?.fundingRate8h ?? s.derivatives?.primaryFundingRate ?? null,
        now: snapshot.now,
        spotMode: s.marketType === "spot",
      });
      const livePivot = calcPivotFromCandles(analysisCandles, { price });
      const liveSmart = detectSmartMoney({
        candles: analysisCandles,
        price,
        pivotBias: livePivot.bias === "wait" ? undefined : livePivot.bias,
      });
      const impulse = scoreImpulse(snapshot);
      const rawArb = arbitrateWaveCall({
        crash: liveCrash,
        preWave: livePreWave,
        vision: liveVision,
        scalp: monitor.liveSignal,
        swing: monitor.liveSwingSignal,
        force: liveForce,
        smartMoney: liveSmart,
        impulse,
      });
      const stats = engineStatsFromHistory();
      const gate = calcQualityGate({
        candles: analysisCandles,
        now: snapshot.now,
        marketType: s.marketType,
        engineStats: stats,
      });
      const arb = applyQualityGate(rawArb, gate);
      const weights = engineWeightMap(stats);
      const prevOdds = useAlertStore.getState().liveTrendOdds;
      const odds = calcTrendOdds({
        candles: analysisCandles,
        smart: liveSmart,
        pivot: livePivot,
        vision: liveVision,
        crash: liveCrash,
        preWave: livePreWave,
        force: liveForce,
        scalp: monitor.liveSignal,
        swing: monitor.liveSwingSignal,
        arbiter: arb,
        htf: gate.htf,
        engineWeights: weights,
        vol: gate.vol,
        prev: prevOdds.confidence > 0 || prevOdds.lean !== "chop" ? prevOdds : null,
      });

      // Track outcomes for weighted engines
      if (Number.isFinite(price) && price > 0) {
        resolveOpenSignals({ symbol: s.symbol, price, now: snapshot.now });
        if (arb.bias !== "wait" && arb.source !== "none" && arb.confidence >= 55) {
          recordSignal({
            symbol: s.symbol,
            side: arb.bias,
            source: arb.source,
            entryPrice: price,
            now: snapshot.now,
          });
        }
      }

      useAlertStore.getState().setLivePreWave(livePreWave);
      useAlertStore.getState().setLiveCrashCatch(liveCrash);
      useAlertStore.getState().setLiveWaveVision(liveVision);
      useAlertStore.getState().setLiveForceFlow(liveForce);
      useAlertStore.getState().setLiveSmartMoney(liveSmart);
      useAlertStore.getState().setLivePivotLevels(livePivot);
      useAlertStore.getState().setLiveArbiter(arb);
      useAlertStore.getState().setLiveTrendOdds(odds);
      useAlertStore.getState().setLiveQualityGate(gate);
      useAlertStore.getState().setEngineStats(stats);

      const replay = s.replay !== null;
      const symbol = s.symbol;

      if (settings.rules.preWave && livePreWave.armed && livePreWave.side !== "none") {
        const key = `${livePreWave.side}-${livePreWave.phase}-${Math.floor(livePreWave.readiness / 5)}`;
        if (key !== lastPreKey) {
          lastPreKey = key;
          events.push({
            id: `prewave-${snapshot.now}-${livePreWave.side}-${livePreWave.phase}`,
            rule: "preWave",
            time: snapshot.now,
            title: `Pre-Wave · ${livePreWave.label}`,
            headline: livePreWave.phase === "trigger" ? "شرارة موجة" : "موجة مسلّحة",
            figure: `${livePreWave.readiness}%`,
            body: livePreWave.reasons.join(" · "),
            tone: livePreWave.side,
          });
        }
      } else if (!livePreWave.armed) {
        lastPreKey = "";
      }

      if (settings.rules.crashCatch && liveCrash.armed && liveCrash.side !== "none") {
        const key = `${liveCrash.side}-${liveCrash.phase}-${Math.floor(liveCrash.risk / 5)}`;
        if (key !== lastCrashKey) {
          lastCrashKey = key;
          events.push({
            id: `crash-${snapshot.now}-${liveCrash.side}-${liveCrash.phase}`,
            rule: "crashCatch",
            time: snapshot.now,
            title: `Crash Catch · ${liveCrash.label}`,
            headline: liveCrash.side === "buy" ? "صعود وشيك" : "سقوط وشيك",
            figure: `${liveCrash.risk}%`,
            body: liveCrash.reasons.join(" · "),
            tone: liveCrash.side,
          });
        }
      } else if (!liveCrash.armed) {
        lastCrashKey = "";
      }

      if (settings.rules.smartMoney && liveSmart.armed && liveSmart.side !== "none") {
        const key = `${liveSmart.side}-${liveSmart.phase}-${Math.floor(liveSmart.readiness / 5)}`;
        if (key !== lastSmartKey) {
          lastSmartKey = key;
          events.push({
            id: `smart-${snapshot.now}-${liveSmart.side}-${liveSmart.phase}`,
            rule: "smartMoney",
            time: snapshot.now,
            title: `Smart Money · ${liveSmart.label}`,
            headline: liveSmart.side === "buy" ? "شراء بعد كنس" : "بيع بعد كنس",
            figure: `${liveSmart.readiness}%`,
            body: liveSmart.reasons.join(" · "),
            tone: liveSmart.side,
          });
        }
      } else if (!liveSmart.armed) {
        lastSmartKey = "";
      }

      // Arbiter flip notification (when wave horizon preferred)
      if (arb.bias !== "wait" && (arb.source === "crashCatch" || arb.source === "preWave" || arb.source === "smartMoney" || arb.source === "impulse")) {
        const key = `${arb.source}-${arb.bias}-${Math.floor(arb.confidence / 10)}`;
        if (key !== lastArbKey) {
          lastArbKey = key;
          // Already covered by pre/crash events; keep key for conflict logging only
        }
      } else if (arb.bias === "wait") {
        lastArbKey = "";
      }

      if (!events.length || !anyRule) return;

      useAlertStore.getState().push(events.map((e) => ({ ...e, symbol, replay })));
      const top = events[events.length - 1]!;
      if (settings.sound) {
        unlockAudio();
        playMaybeStrong(
          top.tone,
          top.rule === "preWave" || top.rule === "crashCatch" || top.rule === "smartMoney",
        );
      }
      if (settings.notifications && !replay) {
        for (const e of events) notify(`${symbol} · ${e.title}`, e.body, e.rule, settings.sound);
      }
    };

    const unsubscribe = store.subscribe(() => {
      if (!timer) timer = setTimeout(evaluate, EVALUATE_MS);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [store]);
}
