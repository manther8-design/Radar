import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import {
  DEFAULT_ALERT_SETTINGS,
  type AlertEvent,
  type AlertSettings,
  type TradeSignalState,
} from "@/lib/engine/alerts";
import { IDLE_PRE_WAVE, type PreWaveState } from "@/lib/engine/preWave";
import { IDLE_CRASH_CATCH, type CrashCatchState } from "@/lib/engine/crashCatch";
import { IDLE_WAVE_VISION, type WaveVisionState } from "@/lib/engine/waveVision";
import { IDLE_FORCE_FLOW, type ForceFlowState } from "@/lib/engine/forceFlow";
import { IDLE_SMART_MONEY, type SmartMoneyState } from "@/lib/engine/smartMoney";
import { IDLE_PIVOT_LEVELS, type PivotLevelsState } from "@/lib/engine/pivotLevels";
import { IDLE_TREND_ODDS, type TrendOddsState } from "@/lib/engine/trendOdds";
import type { ArbiterDecision } from "@/lib/engine/waveArbiter";
import { IDLE_QUALITY_GATE, type QualityGateState } from "@/lib/engine/qualityGate";
import type { EngineStats } from "@/lib/engine/signalOutcomes";

export interface LoggedAlert extends AlertEvent {
  symbol: string;
  replay: boolean;
  dismissed?: boolean;
  shownAt: number;
}

const MAX_LOG = 50;

const IDLE_SIGNAL: TradeSignalState = {
  bias: "wait",
  score: 0,
  reasons: ["Warming up…"],
  price: null,
  vwap: null,
  horizon: "scalp",
};

const IDLE_SWING: TradeSignalState = {
  ...IDLE_SIGNAL,
  horizon: "swing",
  reasons: ["Building session…"],
};

const IDLE_ARBITER: ArbiterDecision = {
  bias: "wait",
  confidence: 0,
  source: "none",
  title: "انتظار",
  detail: "لا اتفاق بين المحركات",
  conflict: false,
  suppressed: [],
};

interface AlertStore {
  settings: AlertSettings;
  log: LoggedAlert[];
  unread: number;
  liveSignal: TradeSignalState;
  liveSwingSignal: TradeSignalState;
  livePreWave: PreWaveState;
  liveCrashCatch: CrashCatchState;
  liveWaveVision: WaveVisionState;
  liveForceFlow: ForceFlowState;
  liveSmartMoney: SmartMoneyState;
  livePivotLevels: PivotLevelsState;
  liveArbiter: ArbiterDecision;
  liveTrendOdds: TrendOddsState;
  liveQualityGate: QualityGateState;
  engineStats: EngineStats[];
  setRule: (rule: keyof AlertSettings["rules"], enabled: boolean) => void;
  setSetting: <K extends Exclude<keyof AlertSettings, "rules">>(key: K, value: AlertSettings[K]) => void;
  setLiveSignal: (signal: TradeSignalState) => void;
  setLiveSwingSignal: (signal: TradeSignalState) => void;
  setLivePreWave: (preWave: PreWaveState) => void;
  setLiveCrashCatch: (crash: CrashCatchState) => void;
  setLiveWaveVision: (vision: WaveVisionState) => void;
  setLiveForceFlow: (force: ForceFlowState) => void;
  setLiveSmartMoney: (smart: SmartMoneyState) => void;
  setLivePivotLevels: (piv: PivotLevelsState) => void;
  setLiveArbiter: (arb: ArbiterDecision) => void;
  setLiveTrendOdds: (odds: TrendOddsState) => void;
  setLiveQualityGate: (gate: QualityGateState) => void;
  setEngineStats: (stats: EngineStats[]) => void;
  push: (events: Omit<LoggedAlert, "shownAt">[]) => void;
  dismiss: (id: string) => void;
  dismissAll: () => void;
  restartTimers: (ids: string[]) => void;
  markRead: () => void;
  clear: () => void;
}

export const useAlertStore = create<AlertStore>()(
  persist(
    (set) => ({
      settings: DEFAULT_ALERT_SETTINGS,
      log: [],
      unread: 0,
      liveSignal: IDLE_SIGNAL,
      liveSwingSignal: IDLE_SWING,
      livePreWave: IDLE_PRE_WAVE,
      liveCrashCatch: IDLE_CRASH_CATCH,
      liveWaveVision: IDLE_WAVE_VISION,
      liveForceFlow: IDLE_FORCE_FLOW,
      liveSmartMoney: IDLE_SMART_MONEY,
      livePivotLevels: IDLE_PIVOT_LEVELS,
      liveArbiter: IDLE_ARBITER,
      liveTrendOdds: IDLE_TREND_ODDS,
      liveQualityGate: IDLE_QUALITY_GATE,
      engineStats: [],
      setRule: (rule, enabled) =>
        set((s) => ({ settings: { ...s.settings, rules: { ...s.settings.rules, [rule]: enabled } } })),
      setSetting: (key, value) => set((s) => ({ settings: { ...s.settings, [key]: value } })),
      setLiveSignal: (liveSignal) => set({ liveSignal }),
      setLiveSwingSignal: (liveSwingSignal) => set({ liveSwingSignal }),
      setLivePreWave: (livePreWave) => set({ livePreWave }),
      setLiveCrashCatch: (liveCrashCatch) => set({ liveCrashCatch }),
      setLiveWaveVision: (liveWaveVision) => set({ liveWaveVision }),
      setLiveForceFlow: (liveForceFlow) => set({ liveForceFlow }),
      setLiveSmartMoney: (liveSmartMoney) => set({ liveSmartMoney }),
      setLivePivotLevels: (livePivotLevels) => set({ livePivotLevels }),
      setLiveArbiter: (liveArbiter) => set({ liveArbiter }),
      setLiveTrendOdds: (liveTrendOdds) => set({ liveTrendOdds }),
      setLiveQualityGate: (liveQualityGate) => set({ liveQualityGate }),
      setEngineStats: (engineStats) => set({ engineStats }),
      push: (events) =>
        set((s) => {
          const shownAt = Date.now();
          const logged = events.map((e) => ({ ...e, shownAt })).reverse();
          return { log: [...logged, ...s.log].slice(0, MAX_LOG), unread: s.unread + events.length };
        }),
      dismiss: (id) => set((s) => ({ log: s.log.map((a) => (a.id === id ? { ...a, dismissed: true } : a)) })),
      dismissAll: () => set((s) => ({ log: s.log.map((a) => (a.dismissed ? a : { ...a, dismissed: true })) })),
      restartTimers: (ids) =>
        set((s) => {
          const now = Date.now();
          return { log: s.log.map((a) => (ids.includes(a.id) ? { ...a, shownAt: now } : a)) };
        }),
      markRead: () => set({ unread: 0 }),
      clear: () => set({ log: [], unread: 0 }),
    }),
    {
      name: "oft-alerts",
      version: 4,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (state) => ({ settings: state.settings }),
      merge: (persisted, current) => {
        const saved = ((persisted ?? {}) as Partial<AlertStore>).settings;
        return {
          ...current,
          settings: {
            ...DEFAULT_ALERT_SETTINGS,
            ...(saved ?? {}),
            rules: { ...DEFAULT_ALERT_SETTINGS.rules, ...(saved?.rules ?? {}) },
          },
        };
      },
    },
  ),
);

export function alertsNeedBackground(): boolean {
  const { settings } = useAlertStore.getState();
  return (
    settings.notifications &&
    typeof Notification !== "undefined" &&
    Notification.permission === "granted" &&
    Object.values(settings.rules).some(Boolean)
  );
}
