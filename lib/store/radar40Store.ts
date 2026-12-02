"use client";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import {
  ALERT_STATE_LABELS,
  DEFAULT_WEIGHTS_40,
  type AlertState40,
  type Direction40,
  type Grade40,
  type Opportunity40Report,
  type ScoreWeights40,
  type Timing40,
} from "@/lib/engine/opportunity40";

export interface SmartAlert40 {
  id: string;
  ts: number;
  symbol: string;
  prevState: AlertState40;
  state: AlertState40;
  titleAr: string;
  titleEn: string;
  direction: Direction40;
  score: number;
  grade: Grade40;
  timing: Timing40;
  price: number;
  reasonAr: string;
}

export interface LoggedSignal40 {
  id: string;
  ts: number;
  symbol: string;
  direction: Direction40;
  score: number;
  grade: Grade40;
  timing: Timing40;
  earlyAccum: boolean;
  rvol: number;
  entryPrice: number;
  factors: Record<keyof ScoreWeights40, number | null>;
  outcomePct: number | null;
  status: "OPEN" | "WIN" | "LOSS";
}

interface SymbolAlertMemory {
  state: AlertState40;
  score: number;
  ts: number;
}

const ACTIVE_STATES = new Set<AlertState40>(["EARLY_WATCH", "OPPORTUNITY", "BREAKOUT"]);

export function computeSuggestedWeights40(
  signals: LoggedSignal40[],
  current: ScoreWeights40,
): { suggested: ScoreWeights40; noteAr: string; ready: boolean } {
  const evaluated = signals.filter((s) => s.outcomePct !== null);
  if (evaluated.length < 12) {
    return {
      suggested: { ...current },
      ready: false,
      noteAr: `تحتاج 12 إشارة مقيّمة على الأقل لاقتراح معايرة أوزان آمنة (الحالي: ${evaluated.length}).`,
    };
  }
  const winners = evaluated.filter((s) => (s.outcomePct ?? 0) > 0);
  const losers = evaluated.filter((s) => (s.outcomePct ?? 0) <= 0);
  if (!winners.length || !losers.length) {
    return {
      suggested: { ...current },
      ready: false,
      noteAr: "تحتاج أمثلة رابحة وخاسرة معاً لحساب معايرة متوازنة.",
    };
  }
  const keys = Object.keys(DEFAULT_WEIGHTS_40) as Array<keyof ScoreWeights40>;
  const raw = {} as ScoreWeights40;
  for (const k of keys) {
    const base = DEFAULT_WEIGHTS_40[k];
    const wVals = winners.map((s) => s.factors[k]).filter((v): v is number => v !== null);
    const lVals = losers.map((s) => s.factors[k]).filter((v): v is number => v !== null);
    if (!wVals.length || !lVals.length) {
      raw[k] = base;
      continue;
    }
    const wMean = wVals.reduce((a, b) => a + b, 0) / wVals.length;
    const lMean = lVals.reduce((a, b) => a + b, 0) / lVals.length;
    const edge = Math.max(-25, Math.min(25, wMean - lMean));
    // 75% shrinkage toward default weights to prevent overfitting
    raw[k] = Math.max(2, base * (1 + 0.25 * (edge / 50)));
  }
  const total = keys.reduce((a, k) => a + raw[k], 0) || 100;
  const suggested = {} as ScoreWeights40;
  for (const k of keys) suggested[k] = Number(((raw[k] * 100) / total).toFixed(2));
  return {
    suggested,
    ready: true,
    noteAr: "تم حساب أوزان مقترحة بتنعيم 75% نحو الأوزان الأصلية لمنع Overfitting.",
  };
}

export interface CalibrationVersion {
  id: string;
  ts: number;
  noteAr: string;
  previousWeights: ScoreWeights40;
  appliedWeights: ScoreWeights40;
}

interface Radar40State {
  weights: ScoreWeights40;
  adaptiveEnabled: boolean;
  calibrationHistory: CalibrationVersion[];
  symbolState: Record<string, SymbolAlertMemory>;
  alertHistory: SmartAlert40[];
  signalLedger: LoggedSignal40[];
  evaluateBatch: (items: Array<{ symbol: string; price: number; report: Opportunity40Report }>) => SmartAlert40[];
  closeSignal: (id: string, exitPrice: number) => void;
  setAdaptiveEnabled: (enabled: boolean) => void;
  applyWeights: (weights: ScoreWeights40, noteAr?: string) => void;
  rollbackCalibration: (versionId: string) => void;
  resetWeights: () => void;
  clearAlerts: () => void;
}

export const useRadar40Store = create<Radar40State>()(
  persist(
    (set, get) => ({
      weights: { ...DEFAULT_WEIGHTS_40 },
      adaptiveEnabled: true,
      calibrationHistory: [],
      symbolState: {},
      alertHistory: [],
      signalLedger: [],

      evaluateBatch: (items) => {
        const now = Date.now();
        const hourBucket = Math.floor(now / 3_600_000);
        const prevMap = { ...get().symbolState };
        const emitted: SmartAlert40[] = [];
        const newLedger: LoggedSignal40[] = [...get().signalLedger];

        // Update open ledger outcomes using latest spot prices
        const priceMap = new Map(items.map((x) => [x.symbol, x.price]));
        for (let i = 0; i < newLedger.length; i++) {
          const sig = newLedger[i]!;
          if (sig.status !== "OPEN") continue;
          const px = priceMap.get(sig.symbol);
          if (!px || sig.entryPrice <= 0) continue;
          const ret = (sig.direction === "CALL" ? px / sig.entryPrice - 1 : 1 - px / sig.entryPrice) * 100;
          newLedger[i] = { ...sig, outcomePct: Number(ret.toFixed(2)) };
        }

        for (const { symbol, price, report } of items) {
          const prev = prevMap[symbol];
          const prevState = prev?.state ?? "NORMAL";
          const prevScore = prev?.score ?? 0;
          const newState = report.alertState;
          const scoreJump = report.score - prevScore;
          const meaningful = newState !== prevState || (ACTIVE_STATES.has(newState) && scoreJump >= 8);

          if (meaningful && newState !== "NORMAL") {
            emitted.push({
              id: `${symbol}-${newState}-${now}`,
              ts: now,
              symbol,
              prevState,
              state: newState,
              titleAr: ALERT_STATE_LABELS[newState].ar,
              titleEn: ALERT_STATE_LABELS[newState].en,
              direction: report.direction,
              score: report.score,
              grade: report.grade,
              timing: report.timing,
              price,
              reasonAr: report.reasonsAr[0] ?? "",
            });
          }

          prevMap[symbol] = { state: newState, score: report.score, ts: now };

          // Log directional signals >= 60 once per hour per symbol+direction
          if ((report.direction === "CALL" || report.direction === "PUT") && report.score >= 60) {
            const exists = newLedger.some(
              (s) => s.symbol === symbol && s.direction === report.direction && Math.floor(s.ts / 3_600_000) === hourBucket,
            );
            if (!exists) {
              newLedger.unshift({
                id: `sig-${symbol}-${now}`,
                ts: now,
                symbol,
                direction: report.direction,
                score: report.score,
                grade: report.grade,
                timing: report.timing,
                earlyAccum: report.accumulation.isEarlyAccumulation,
                rvol: report.rvol,
                entryPrice: price,
                factors: { ...report.factorPcts },
                outcomePct: null,
                status: "OPEN",
              });
            }
          }
        }

        set({
          symbolState: prevMap,
          alertHistory: [...emitted, ...get().alertHistory].slice(0, 120),
          signalLedger: newLedger.slice(0, 300),
        });
        return emitted;
      },

      closeSignal: (id, exitPrice) => {
        set({
          signalLedger: get().signalLedger.map((s) => {
            if (s.id !== id || exitPrice <= 0) return s;
            const ret = (s.direction === "CALL" ? exitPrice / s.entryPrice - 1 : 1 - exitPrice / s.entryPrice) * 100;
            return {
              ...s,
              outcomePct: Number(ret.toFixed(2)),
              status: ret > 0 ? "WIN" : "LOSS",
            };
          }),
        });
      },

      setAdaptiveEnabled: (enabled) => set({ adaptiveEnabled: enabled }),

      applyWeights: (weights, noteAr = "تطبيق معايرة أوزان جديدة") => {
        if (!get().adaptiveEnabled) return;
        const prev = { ...get().weights };
        const entry: CalibrationVersion = {
          id: `cal-${Date.now()}`,
          ts: Date.now(),
          noteAr,
          previousWeights: prev,
          appliedWeights: { ...weights },
        };
        set({
          weights: { ...weights },
          calibrationHistory: [entry, ...get().calibrationHistory].slice(0, 20),
        });
      },

      rollbackCalibration: (versionId) => {
        const hit = get().calibrationHistory.find((v) => v.id === versionId);
        if (!hit) return;
        set({ weights: { ...hit.previousWeights } });
      },

      resetWeights: () => {
        const prev = { ...get().weights };
        const entry: CalibrationVersion = {
          id: `cal-reset-${Date.now()}`,
          ts: Date.now(),
          noteAr: "استعادة الأوزان الافتراضية المستقرة",
          previousWeights: prev,
          appliedWeights: { ...DEFAULT_WEIGHTS_40 },
        };
        set({
          weights: { ...DEFAULT_WEIGHTS_40 },
          calibrationHistory: [entry, ...get().calibrationHistory].slice(0, 20),
        });
      },
      clearAlerts: () => set({ symbolState: {}, alertHistory: [] }),
    }),
    {
      name: "oft-radar-40-v1",
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
    },
  ),
);
