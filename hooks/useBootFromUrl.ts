"use client";

import { useEffect, useRef } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { preferredStocksVenue } from "@/lib/config/venues";
import type { MarketType, Timeframe, ToolProfile } from "@/lib/types/market";

const VIEWS = new Set<ToolProfile>(["watch", "waves", "order-flow", "liquidity", "volatility"]);
const MARKETS = new Set<MarketType>(["stocks", "spot", "perpetual", "forex"]);
const TIMEFRAMES = new Set<Timeframe>(["1m", "5m", "15m", "30m", "1h", "4h", "1d"]);

/**
 * Deep-link: /?symbol=TSLA&market=stocks&view=waves&tf=15m
 * Used by Watch Board "open in new tab".
 */
export function useBootFromUrl() {
  const applied = useRef(false);
  const setSymbol = useSessionStore((s) => s.setSymbol);
  const setMarketType = useSessionStore((s) => s.setMarketType);
  const setVenue = useSessionStore((s) => s.setVenue);
  const setTimeframe = useSessionStore((s) => s.setTimeframe);
  const setToolProfile = useUIStore((s) => s.setToolProfile);
  const setWaveFullscreen = useUIStore((s) => s.setWaveFullscreen);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const q = new URLSearchParams(window.location.search);
    const symbol = (q.get("symbol") ?? "").toUpperCase().trim();
    const marketRaw = (q.get("market") ?? "").toLowerCase();
    const viewRaw = (q.get("view") ?? "").toLowerCase();
    const tfRaw = (q.get("tf") ?? q.get("timeframe") ?? "").toLowerCase();
    const market = MARKETS.has(marketRaw as MarketType) ? (marketRaw as MarketType) : null;
    const view = VIEWS.has(viewRaw as ToolProfile) ? (viewRaw as ToolProfile) : null;
    const tf = TIMEFRAMES.has(tfRaw as Timeframe) ? (tfRaw as Timeframe) : null;

    if (!symbol && !market && !view && !tf) return;

    const apply = () => {
      if (applied.current) return;
      applied.current = true;
      if (market) setMarketType(market);
      if (tf) setTimeframe(tf);
      if (symbol) {
        const m = market ?? "stocks";
        if (m === "stocks") setVenue(preferredStocksVenue(symbol));
        setSymbol(symbol);
      }
      if (view) {
        setToolProfile(view);
        setWaveFullscreen(view === "waves");
      }
    };

    // Apply after persist rehydrate; Strict Mode safe (idempotent via applied flag).
    const t0 = window.setTimeout(apply, 0);
    const t1 = window.setTimeout(apply, 50);
    const t2 = window.setTimeout(apply, 200);
    void Promise.resolve(useUIStore.persist.rehydrate()).then(() => apply());

    return () => {
      window.clearTimeout(t0);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [setSymbol, setMarketType, setVenue, setTimeframe, setToolProfile, setWaveFullscreen]);
}

/** Build a shareable detail URL for a watch-board symbol + current timeframe. */
export function watchDetailHref(symbol: string, timeframe: Timeframe = "5m"): string {
  const q = new URLSearchParams({
    symbol: symbol.toUpperCase(),
    market: "stocks",
    view: "waves",
    tf: timeframe,
  });
  return `/?${q.toString()}`;
}
