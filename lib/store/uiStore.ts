import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { applyTheme, type Theme } from "@/lib/theme";
import type { HeatmapSettings, PanelVisibility, ToolProfile } from "@/lib/types/market";

// Workspace presets. Each profile is a starting layout; panels stay
// individually toggleable from the Panels menu.
export const PROFILE_PANELS: Record<ToolProfile, PanelVisibility> = {
  "order-flow": {
    footprint: true, volumeProfile: true, heatmap: false, orderBook: true, obi: true,
    timeSales: true, cvd: true, volumeZ: true, volatility: false, depthOfMarket: false,
    liquidations: true, openInterest: true, venues: false,
    preWave: true, crashCatch: true, waveVision: true, forceFlow: true, smartMoney: true, pivotLevels: true,
  },
  liquidity: {
    footprint: true, volumeProfile: true, heatmap: true, orderBook: true, obi: true,
    timeSales: false, cvd: false, volumeZ: false, volatility: false, depthOfMarket: true,
    liquidations: true, openInterest: false, venues: true,
    preWave: false, crashCatch: false, waveVision: false, forceFlow: false, smartMoney: false, pivotLevels: false,
  },
  volatility: {
    footprint: true, volumeProfile: true, heatmap: false, orderBook: false, obi: false,
    timeSales: true, cvd: false, volumeZ: true, volatility: true, depthOfMarket: false,
    liquidations: false, openInterest: true, venues: false,
    preWave: true, crashCatch: true, waveVision: true, forceFlow: true, smartMoney: true, pivotLevels: true,
  },
  waves: {
    footprint: true, volumeProfile: false, heatmap: false, orderBook: false, obi: false,
    timeSales: false, cvd: false, volumeZ: false, volatility: false, depthOfMarket: false,
    liquidations: false, openInterest: false, venues: false,
    preWave: true, crashCatch: true, waveVision: true, forceFlow: true, smartMoney: true, pivotLevels: true,
  },
  watch: {
    footprint: false, volumeProfile: false, heatmap: false, orderBook: false, obi: false,
    timeSales: false, cvd: false, volumeZ: false, volatility: false, depthOfMarket: false,
    liquidations: false, openInterest: false, venues: false,
    preWave: false, crashCatch: false, waveVision: false, forceFlow: false, smartMoney: false, pivotLevels: false,
  },
};

export type FootprintMode = "bidask" | "delta" | "volume";

export interface IndicatorSettings {
  vwap: boolean;
  vwapBands: boolean; // ±1σ and ±2σ volume-weighted bands
  vwapColor: string | null; // null = theme colour
  sessionPoc: boolean;
  valueArea: boolean;
  valueAreaPct: number; // 0.6 | 0.7 | 0.8
  sessionHighLow: boolean;
  pocColor: string | null;
  imbalances: boolean;
  imbalanceRatio: number; // 2 | 2.5 | 3 | 4
  stackedImbalances: boolean;
  stackedLevels: number; // 2..5
  candlePoc: boolean;
  ohlcStrip: boolean;
  summaryRows: boolean;
  lastPrice: boolean;
  liquidations: boolean; // liquidation bubbles on the footprint (perpetuals)
  bigTrades: boolean; // big-print bubbles on the footprint
  bigTradeRatio: number; // 5 | 10 | 20 | 50 × the session average print
  absorption: boolean; // absorption markers on the footprint
  icebergs: boolean; // iceberg markers on the footprint
  priorDay: boolean; // previous UTC day's POC / VAH / VAL / VWAP
  nakedPocs: boolean; // untested POCs of earlier days
}

export const DEFAULT_INDICATORS: IndicatorSettings = {
  vwap: true,
  vwapBands: false,
  vwapColor: null,
  sessionPoc: true,
  valueArea: true,
  valueAreaPct: 0.7,
  sessionHighLow: false,
  pocColor: null,
  imbalances: true,
  imbalanceRatio: 3,
  stackedImbalances: true,
  stackedLevels: 3,
  candlePoc: true,
  ohlcStrip: true,
  summaryRows: true,
  lastPrice: true,
  liquidations: true,
  bigTrades: true,
  bigTradeRatio: 10,
  absorption: true,
  icebergs: true,
  priorDay: true,
  nakedPocs: true,
};

interface UIStore {
  toolProfile: ToolProfile;
  panels: PanelVisibility;
  theme: Theme;
  heatmap: HeatmapSettings;
  footprintMode: FootprintMode;
  /** Expand footprint chart to fill the workspace. */
  chartFullscreen: boolean;
  /** Expand wave monitor to fill the workspace. */
  waveFullscreen: boolean;
  indicators: IndicatorSettings;
  setIndicator: <K extends keyof IndicatorSettings>(key: K, value: IndicatorSettings[K]) => void;
  resetIndicators: () => void;
  setToolProfile: (profile: ToolProfile) => void;
  setPanelVisible: (panel: keyof PanelVisibility, visible: boolean) => void;
  setTheme: (theme: Theme) => void;
  setHeatmapVisible: (mode: keyof HeatmapSettings, visible: boolean) => void;
  setFootprintMode: (mode: FootprintMode) => void;
  setChartFullscreen: (on: boolean) => void;
  setWaveFullscreen: (on: boolean) => void;
}

export const useUIStore = create<UIStore>()(
  persist(
    (set) => ({
      toolProfile: "order-flow",
      panels: PROFILE_PANELS["order-flow"],
      theme: "obsidian",
      heatmap: { tradedVolume: false, restingLiquidity: false },
      footprintMode: "bidask",
      chartFullscreen: false,
      waveFullscreen: false,
      indicators: DEFAULT_INDICATORS,
      setIndicator: (key, value) => set((state) => ({ indicators: { ...state.indicators, [key]: value } })),
      resetIndicators: () => set({ indicators: DEFAULT_INDICATORS }),
      setToolProfile: (toolProfile) => {
        const panels = PROFILE_PANELS[toolProfile];
        set({
          toolProfile,
          panels,
          heatmap: { tradedVolume: panels.heatmap, restingLiquidity: toolProfile === "liquidity" },
          waveFullscreen: toolProfile === "waves",
          chartFullscreen: false,
        });
      },
      setPanelVisible: (panel, visible) =>
        set((state) => ({
          panels: { ...state.panels, [panel]: visible },
          heatmap: panel === "heatmap" ? { ...state.heatmap, tradedVolume: visible } : state.heatmap,
        })),
      setTheme: (theme) => {
        applyTheme(theme);
        set({ theme });
      },
      setHeatmapVisible: (mode, visible) =>
        set((state) => ({
          heatmap: { ...state.heatmap, [mode]: visible },
          panels: mode === "tradedVolume" ? { ...state.panels, heatmap: visible } : state.panels,
        })),
      setFootprintMode: (footprintMode) => set({ footprintMode }),
      setChartFullscreen: (chartFullscreen) =>
        set((s) => ({ chartFullscreen, waveFullscreen: chartFullscreen ? false : s.waveFullscreen })),
      setWaveFullscreen: (waveFullscreen) =>
        set((s) => ({ waveFullscreen, chartFullscreen: waveFullscreen ? false : s.chartFullscreen })),
    }),
    {
      name: "oft-ui-preferences",
      version: 9,
      storage: createJSONStorage(() => safeLocalStorage),
      // Hydrated manually after mount to keep SSR markup stable.
      skipHydration: true,
      partialize: (state) => ({
        toolProfile: state.toolProfile,
        panels: state.panels,
        theme: state.theme,
        heatmap: state.heatmap,
        footprintMode: state.footprintMode,
        chartFullscreen: state.chartFullscreen,
        waveFullscreen: state.waveFullscreen,
        indicators: state.indicators,
      }),
      // v9: the old default "Midnight" moves to the unified Obsidian Gold look (can be switched back).
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Partial<UIStore>;
        if (version < 9 && (p.theme === "dark" || p.theme === undefined)) p.theme = "obsidian";
        return p as UIStore;
      },
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<UIStore>;
        return {
          ...current,
          ...saved,
          panels: { ...current.panels, ...(saved.panels ?? {}) },
          indicators: { ...DEFAULT_INDICATORS, ...(saved.indicators ?? {}) },
          heatmap: { ...current.heatmap, ...(saved.heatmap ?? {}) },
        };
      },
    }
  )
);
