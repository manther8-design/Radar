"use client";

import { useEffect, useState } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import {
  parseBinanceSeedBars,
  seedBarsToCandles,
  TIMEFRAME_MS,
  WAVE_SEED_BARS,
} from "@/lib/engine/historySeed";
import { parseYahooChart, yahooParamsForTf } from "@/lib/engine/watchSnapshot";
import type { Timeframe } from "@/lib/types/market";

const BINANCE_INTERVAL: Record<Timeframe, string> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "4h": "4h",
  "1d": "1d",
};

export type WaveSeedStatus = "idle" | "loading" | "ready" | "error" | "skipped";

/**
 * Seed footprint candle history so wave engines are not stuck at 0%.
 * Crypto → Binance klines · Stocks → Yahoo chart proxy.
 */
export function useWaveHistorySeed(): { status: WaveSeedStatus; error?: string; barCount: number } {
  const symbol = useSessionStore((s) => s.symbol);
  const marketType = useSessionStore((s) => s.marketType);
  const timeframe = useSessionStore((s) => s.timeframe);
  const tickSize = useSessionStore((s) => s.tickSize);
  const seedHistoryCandles = useSessionStore((s) => s.seedHistoryCandles);
  const replay = useSessionStore((s) => s.replay);
  const [status, setStatus] = useState<WaveSeedStatus>("idle");
  const [error, setError] = useState<string | undefined>();
  const [barCount, setBarCount] = useState(0);

  useEffect(() => {
    if (replay) {
      setStatus("skipped");
      setBarCount(0);
      return;
    }
    if (marketType === "forex") {
      setStatus("skipped");
      setBarCount(0);
      return;
    }

    const controller = new AbortController();
    setStatus("loading");
    setError(undefined);
    setBarCount(0);

    const timer = setTimeout(() => {
      const tick = tickSize > 0 ? tickSize : 0.01;
      const tfMs = TIMEFRAME_MS[timeframe];

      const applyBars = (bars: { time: number; open: number; high: number; low: number; close: number; volume: number }[]) => {
        const seeded = seedBarsToCandles(bars, { tickSize: tick, timeframeMs: tfMs });
        if (seeded.length < 8) throw new Error("Too few seed bars");
        seedHistoryCandles(seeded);
        setBarCount(seeded.length);
        setStatus("ready");
      };

      if (marketType === "stocks") {
        const { interval, range } = yahooParamsForTf(timeframe);
        const url = `/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
        fetch(url, { signal: controller.signal, cache: "no-store" })
          .then(async (res) => {
            if (!res.ok) throw new Error(`Yahoo seed ${res.status}`);
            return res.json();
          })
          .then((json) => {
            const { bars } = parseYahooChart(json);
            applyBars(bars.slice(0, -1));
          })
          .catch((err: unknown) => {
            if (controller.signal.aborted) return;
            setStatus("error");
            setError(err instanceof Error ? err.message : String(err));
          });
        return;
      }

      const kind = marketType === "perpetual" ? "perpetual" : "spot";
      const interval = BINANCE_INTERVAL[timeframe];
      const limit = Math.min(500, Math.max(WAVE_SEED_BARS + 8, 100));
      const base =
        kind === "perpetual"
          ? "https://fapi.binance.com/fapi/v1/klines"
          : "https://api.binance.com/api/v3/klines";
      const url = `${base}?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`;

      fetch(url, { signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) throw new Error(`Seed klines ${res.status}`);
          return (await res.json()) as unknown[][];
        })
        .then((rows) => {
          applyBars(parseBinanceSeedBars(rows).slice(0, -1));
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setStatus("error");
          setError(err instanceof Error ? err.message : String(err));
        });
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [symbol, marketType, timeframe, tickSize, replay, seedHistoryCandles]);

  return { status, error, barCount };
}
