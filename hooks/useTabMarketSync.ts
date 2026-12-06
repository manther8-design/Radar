"use client";

import { useEffect, useRef } from "react";
import { useSessionStore, useSessionStoreApi } from "@/lib/session/SessionContext";
import type { TerminalStore } from "@/lib/store/terminalStore";
import { mismatched } from "@/lib/engine/candleSanity";
import {
  broadcastSnapshot,
  deserializeCandle,
  loadMarketSnapshot,
  marketCacheKey,
  requestSnapshot,
  saveMarketSnapshot,
  serializeCandle,
  subscribeTabSync,
  type MarketSnapshot,
} from "@/lib/sync/tabMarketCache";

const SAVE_MS = 2_000;

function buildSnapshot(s: TerminalStore): MarketSnapshot {
  return {
    key: marketCacheKey(s.symbol, s.marketType, s.timeframe),
    symbol: s.symbol,
    marketType: s.marketType,
    timeframe: s.timeframe,
    savedAt: Date.now(),
    candles: s.candles.map(serializeCandle),
    currentCandle: s.currentCandle ? serializeCandle(s.currentCandle) : null,
    flowBars: s.flowBars.slice(-1800),
    session: s.session,
    ticker: s.ticker,
    volumeProfile: s.volumeProfile,
  };
}

function applySnap(store: { getState: () => TerminalStore }, snap: MarketSnapshot, expectedKey: string) {
  if (snap.key !== expectedKey) return;
  const cur = store.getState();
  if (snap.symbol && snap.symbol.toUpperCase() !== cur.symbol.toUpperCase()) return;
  const candles = snap.candles.map(deserializeCandle);
  // Reject snapshots whose candles disagree with their own price or with the live price.
  const ref = cur.ticker?.price ?? snap.ticker?.price ?? null;
  if (mismatched(candles, ref)) return;
  store.getState().hydrateMarketSnapshot({
    candles,
    currentCandle: snap.currentCandle ? deserializeCandle(snap.currentCandle) : null,
    flowBars: snap.flowBars,
    session: snap.session,
    ticker: snap.ticker,
    volumeProfile: snap.volumeProfile,
  });
}

/**
 * Hydrate from IndexedDB / peer tabs on open, then keep publishing
 * candles + volumes so other tabs never cold-start.
 */
export function useTabMarketSync() {
  const store = useSessionStoreApi();
  const symbol = useSessionStore((s) => s.symbol);
  const marketType = useSessionStore((s) => s.marketType);
  const timeframe = useSessionStore((s) => s.timeframe);
  const candleCount = useSessionStore((s) => s.candles.length);
  const flowCount = useSessionStore((s) => s.flowBars.length);
  const sessionVol = useSessionStore((s) => s.session?.volume ?? 0);
  const hydratedKey = useRef("");

  useEffect(() => {
    const key = marketCacheKey(symbol, marketType, timeframe);
    let cancelled = false;
    hydratedKey.current = "";

    void (async () => {
      const snap = await loadMarketSnapshot(key);
      if (cancelled) return;
      if (snap && store.getState().candles.length < snap.candles.length) {
        applySnap(store, snap, key);
        hydratedKey.current = key;
      }
      requestSnapshot(key);
    })();

    return () => {
      cancelled = true;
    };
  }, [symbol, marketType, timeframe, store]);

  useEffect(() => {
    const key = marketCacheKey(symbol, marketType, timeframe);
    return subscribeTabSync({
      onSnapshot: (snap) => {
        if (snap.key !== key) return;
        const local = store.getState();
        if (
          local.candles.length < snap.candles.length ||
          (local.flowBars.length < snap.flowBars.length && snap.savedAt > Date.now() - 15_000)
        ) {
          applySnap(store, snap, key);
        }
      },
      onRequest: (reqKey) => {
        if (reqKey !== key) return;
        const s = store.getState();
        if (!s.candles.length && !s.flowBars.length) return;
        if (mismatched(s.candles, s.ticker?.price)) return;
        const snap = buildSnapshot(s);
        broadcastSnapshot(snap);
        void saveMarketSnapshot(snap);
      },
    });
  }, [symbol, marketType, timeframe, store]);

  useEffect(() => {
    const key = marketCacheKey(symbol, marketType, timeframe);
    const timer = window.setInterval(() => {
      const s = store.getState();
      if (marketCacheKey(s.symbol, s.marketType, s.timeframe) !== key) return;
      if (!s.candles.length && !s.flowBars.length) return;
      if (mismatched(s.candles, s.ticker?.price)) return;
      const snap = buildSnapshot(s);
      broadcastSnapshot(snap);
      void saveMarketSnapshot(snap);
    }, SAVE_MS);
    return () => window.clearInterval(timer);
  }, [symbol, marketType, timeframe, store, candleCount, flowCount, sessionVol]);
}
