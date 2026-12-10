"use client";

import { PaperLiveDock } from "@/components/PaperLiveDock";
import React, { useEffect, useLayoutEffect } from "react";
import { useMarketData } from "@/hooks/useMarketData";
import { useAlerts } from "@/hooks/useAlerts";
import { useTradePlan } from "@/hooks/useTradePlan";
import { useWaveHistorySeed } from "@/hooks/useWaveHistorySeed";
import { useAlertStore } from "@/lib/store/alertStore";
import { useCustomStocks } from "@/lib/store/customStocks";
import { useTradeStore } from "@/lib/store/tradeStore";
import AlertToasts from "@/components/AlertToasts";
import ReplayBar from "@/components/ReplayBar";
import { MarketSessionProvider, useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { applyTheme } from "@/lib/theme";
import TopBar from "@/components/TopBar";
import MarketStatsBar from "@/components/MarketStatsBar";
import SignalBanner from "@/components/SignalBanner";
import TradePlanPanel from "@/components/TradePlanPanel";
import PreWaveBanner from "@/components/PreWaveBanner";
import CrashCatchBanner from "@/components/CrashCatchBanner";
import PreWavePanel from "@/components/PreWavePanel";
import CrashCatchPanel from "@/components/CrashCatchPanel";
import WaveVisionPanel from "@/components/WaveVisionPanel";
import ForceFlowPanel from "@/components/ForceFlowPanel";
import SmartMoneyPanel from "@/components/SmartMoneyPanel";
import PivotLevelsPanel from "@/components/PivotLevelsPanel";
import WaveMonitorScreen from "@/components/WaveMonitorScreen";
import WatchBoardScreen from "@/components/WatchBoardScreen";
import FootprintChart from "@/components/FootprintChart";
import { useWarmupNotify } from "@/hooks/useWarmupNotify";
import { useBootFromUrl } from "@/hooks/useBootFromUrl";
import { useTabMarketSync } from "@/hooks/useTabMarketSync";
import OrderBookPanel from "@/components/OrderBook";
import OBIPanel from "@/components/OBIPanel";
import TimeAndSales from "@/components/TimeAndSales";
import DepthOfMarket from "@/components/DepthOfMarket";
import CVDPanel from "@/components/CVDPanel";
import VolumeZScorePanel from "@/components/VolumeZScorePanel";
import VolatilityPanel from "@/components/VolatilityPanel";
import LiquidationsPanel from "@/components/LiquidationsPanel";
import OpenInterestPanel from "@/components/OpenInterestPanel";
import VenuesPanel from "@/components/VenuesPanel";
import GlobalTooltip from "@/components/GlobalTooltip";
import HoverHint from "@/components/HoverHint";
import StatusBar from "@/components/StatusBar";
import BugReportDialog from "@/components/BugReportDialog";
import type { PanelVisibility } from "@/lib/types/market";
import InstitutionalOpportunityPanel from "@/components/InstitutionalOpportunityPanel";
import InstitutionalMultiStockRadar from "@/components/InstitutionalMultiStockRadar";
import EquityTradeFlowPanel from "@/components/EquityTradeFlowPanel";

const STUDIES: { key: keyof PanelVisibility; Component: React.ComponentType; perpOnly?: boolean }[] = [
  { key: "preWave", Component: PreWavePanel },
  { key: "crashCatch", Component: CrashCatchPanel },
  { key: "smartMoney", Component: SmartMoneyPanel },
  { key: "pivotLevels", Component: PivotLevelsPanel },
  { key: "forceFlow", Component: ForceFlowPanel },
  { key: "waveVision", Component: WaveVisionPanel },
  { key: "cvd", Component: CVDPanel },
  { key: "volumeZ", Component: VolumeZScorePanel },
  { key: "openInterest", Component: OpenInterestPanel, perpOnly: true },
  { key: "liquidations", Component: LiquidationsPanel, perpOnly: true },
  { key: "venues", Component: VenuesPanel },
  { key: "volatility", Component: VolatilityPanel },
  { key: "depthOfMarket", Component: DepthOfMarket },
];

const WAVE_STUDY_KEYS = new Set<keyof PanelVisibility>([
  "preWave",
  "crashCatch",
  "smartMoney",
  "pivotLevels",
  "forceFlow",
  "waveVision",
]);

export default function Terminal() {
  return (
    <MarketSessionProvider>
      <SessionTerminal />
    </MarketSessionProvider>
  );
}

function SessionTerminal() {
  useBootFromUrl();
  useMarketData();
  useWaveHistorySeed();
  useTabMarketSync();
  useAlerts();
  useTradePlan();
  useWarmupNotify();

  const panels = useUIStore((s) => s.panels);
  const theme = useUIStore((s) => s.theme);
  const toolProfile = useUIStore((s) => s.toolProfile);
  const waveFullscreen = useUIStore((s) => s.waveFullscreen);
  const setWaveFullscreen = useUIStore((s) => s.setWaveFullscreen);
  const wavesMode = toolProfile === "waves";
  const watchMode = toolProfile === "watch";
  const [sidebarWidth, setSidebarWidth] = React.useState(320);
  const [dockHeight, setDockHeight] = React.useState(236);
  const [obiHeight, setObiHeight] = React.useState(160);
  const [bookShare, setBookShare] = React.useState(0.56);
  const [showWaveFootprint, setShowWaveFootprint] = React.useState(false);
  const sidebarRef = React.useRef<HTMLElement>(null);

  useEffect(() => {
    void useUIStore.persist.rehydrate();
    void useAlertStore.persist.rehydrate();
    void useCustomStocks.persist.rehydrate();
    void useTradeStore.persist.rehydrate();
    void import("@/lib/store/watchBoardStore").then((m) => m.useWatchBoardStore.persist.rehydrate());
    void import("@/lib/store/radar40Store").then((m) => m.useRadar40Store.persist.rehydrate());
    void import("@/lib/store/riskStore").then((m) => m.useRiskStore.persist.rehydrate());
    void import("@/lib/store/topBoardStore").then((m) => m.useTopBoardStore.persist.rehydrate());
    void import("@/lib/store/learnStore").then(async (m) => { await m.useLearnStore.persist.rehydrate(); m.useLearnStore.getState().rebuildModel(); });
    // The options radar runs in its own tab: follow its paper trades / board via storage events.
    const pending = new Map<string, ReturnType<typeof setTimeout>>();
    const later = (key: string, fn: () => void) => { if (pending.has(key)) return; pending.set(key, setTimeout(() => { pending.delete(key); fn(); }, 3_000)); };
    const onStorage = (e: StorageEvent) => {
      if (e.key === "oft-learn-v1") later(e.key, () => void import("@/lib/store/learnStore").then((m) => m.useLearnStore.persist.rehydrate()));
      if (e.key === "oft-top10-v1") later(e.key, () => void import("@/lib/store/topBoardStore").then((m) => m.useTopBoardStore.persist.rehydrate()));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useLayoutEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!waveFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWaveFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [waveFullscreen, setWaveFullscreen]);

  const valueAreaPct = useUIStore((s) => s.indicators.valueAreaPct);
  const setValueAreaPct = useSessionStore((s) => s.setValueAreaPct);
  useEffect(() => setValueAreaPct(valueAreaPct), [valueAreaPct, setValueAreaPct]);

  const marketType = useSessionStore((s) => s.marketType);
  const studies = STUDIES.filter(
    (study) =>
      panels[study.key] &&
      (!study.perpOnly || marketType === "perpetual") &&
      !(wavesMode && WAVE_STUDY_KEYS.has(study.key)),
  );
  const showSidebar = !wavesMode && !watchMode && (panels.orderBook || panels.obi || panels.timeSales);
  const hideChrome = waveFullscreen || watchMode;

  return (
    <div
      className={`terminal${wavesMode ? " is-waves-mode" : ""}${watchMode ? " is-watch-mode" : ""}${waveFullscreen ? " is-wave-full" : ""}`}
    >
      <GlobalTooltip />
      <HoverHint />
      <BugReportDialog />
      <TopBar />
      {!hideChrome && <ReplayBar />}
      {!hideChrome && <MarketStatsBar />}
      {!hideChrome && <PreWaveBanner />}
      {!hideChrome && <CrashCatchBanner />}
      {!hideChrome && <SignalBanner />}
      {!hideChrome && !wavesMode && !watchMode && <TradePlanPanel />}

      <div className="workspace">
        <div className="workspace-main">
          {watchMode ? (
            <WatchBoardScreen />
          ) : wavesMode ? (
            <>
              <div className="wave-monitor-area">
                <WaveMonitorScreen
                  footprintOpen={showWaveFootprint}
                  onToggleFootprint={() => setShowWaveFootprint((v) => !v)}
                />
              </div>
              {!waveFullscreen && showWaveFootprint && (
                <div className="chart-area chart-area-compact">
                  <FootprintChart />
                </div>
              )}
            </>
          ) : (
            <>
              <div className="chart-area">
                <FootprintChart />
              </div>
              <div className="institutional-engine-wrap"><InstitutionalOpportunityPanel /></div>
              <InstitutionalMultiStockRadar />
              <EquityTradeFlowPanel />
              {studies.length > 0 && (
                <div className="studies-dock" style={{ height: dockHeight }}>
                  <ResizeHandle direction="top" onResize={(d) => setDockHeight((h) => clamp(h - d, 180, 560))} />
                  {studies.map(({ key, Component }) => (
                    <div key={key} className="study-slot">
                      <Component />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {showSidebar && (
          <aside className="sidebar" style={{ width: sidebarWidth }} ref={sidebarRef}>
            <ResizeHandle direction="left" onResize={(d) => setSidebarWidth((w) => clamp(w - d, 260, 520))} />
            {panels.orderBook && (
              <div className="sidebar-slot" style={{ flex: panels.timeSales ? `${bookShare} 1 0` : "1 1 0" }}>
                <OrderBookPanel />
                {panels.timeSales && (
                  <ResizeHandle
                    direction="bottom"
                    onResize={(d) => {
                      const total = sidebarRef.current?.clientHeight ?? 800;
                      setBookShare((s) => clamp(s + d / total, 0.25, 0.8));
                    }}
                  />
                )}
              </div>
            )}
            {panels.obi && (
              <div className="sidebar-slot" style={{ flex: `0 0 ${obiHeight}px` }}>
                <OBIPanel />
                <ResizeHandle direction="bottom" onResize={(d) => setObiHeight((h) => clamp(h + d, 140, 340))} />
              </div>
            )}
            {panels.timeSales && (
              <div className="sidebar-slot" style={{ flex: panels.orderBook ? `${1 - bookShare} 1 0` : "1 1 0" }}>
                <TimeAndSales />
              </div>
            )}
          </aside>
        )}
      </div>

      {!hideChrome && <StatusBar />}
      <AlertToasts />
      <PaperLiveDock />
      {/* Options Whale Hunter: always reachable, independent of the main layout height */}
      {/* Opens the options radar in its own browser tab; this page is not reloaded. */}
      <a className="cor-launcher" href="/options" target="_blank" rel="noopener" aria-label="Cheap Options Whale Hunter — new tab">🐋 ماسح الخيارات</a>
    </div>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function ResizeHandle({
  direction,
  onResize,
}: {
  direction: "left" | "right" | "top" | "bottom";
  onResize: (delta: number) => void;
}) {
  const start = React.useRef(0);
  const vertical = direction === "top" || direction === "bottom";
  return (
    <span
      className={`resize-handle resize-handle-${direction}`}
      role="separator"
      aria-orientation={vertical ? "horizontal" : "vertical"}
      onPointerDown={(event) => {
        event.preventDefault();
        start.current = vertical ? event.clientY : event.clientX;
        const move = (moveEvent: PointerEvent) => {
          const current = vertical ? moveEvent.clientY : moveEvent.clientX;
          const delta = current - start.current;
          if (delta !== 0) {
            onResize(delta);
            start.current = current;
          }
        };
        const stop = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", stop);
          document.body.classList.remove("is-resizing", "is-resizing-row");
        };
        document.body.classList.add("is-resizing");
        if (vertical) document.body.classList.add("is-resizing-row");
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", stop, { once: true });
      }}
    />
  );
}
