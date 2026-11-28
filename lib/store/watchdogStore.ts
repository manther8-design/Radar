"use client";

import { create } from "zustand";
import { evaluateWatchdog, type WatchdogReport } from "@/lib/engine/v4/dataQuality";

export interface OutageLogEntry {
  ts: number;
  provider: string;
  symbol: string;
  error: string;
}

interface WatchdogState {
  lastSuccessAt: number | null;
  latenciesMs: number[];
  recentResults: boolean[]; // true = ok, false = error (rolling last 40 fetches)
  outageLog: OutageLogEntry[];
  report: WatchdogReport;
  recordFetch: (provider: string, symbol: string, ok: boolean, latencyMs: number, error?: string) => void;
  refreshHealth: () => void;
}

function computeReport(s: { lastSuccessAt: number | null; latenciesMs: number[]; recentResults: boolean[] }): WatchdogReport {
  const avgLat = s.latenciesMs.length
    ? s.latenciesMs.reduce((a, b) => a + b, 0) / s.latenciesMs.length
    : null;
  const errs = s.recentResults.filter((x) => !x).length;
  return evaluateWatchdog({
    lastSuccessAt: s.lastSuccessAt,
    avgLatencyMs: avgLat,
    recentTotalFetches: s.recentResults.length,
    recentErrorFetches: errs,
  });
}

export const useWatchdogStore = create<WatchdogState>()((set, get) => ({
  lastSuccessAt: null,
  latenciesMs: [],
  recentResults: [],
  outageLog: [],
  report: evaluateWatchdog({
    lastSuccessAt: null,
    avgLatencyMs: null,
    recentTotalFetches: 0,
    recentErrorFetches: 0,
  }),

  recordFetch: (provider, symbol, ok, latencyMs, error) => {
    const prev = get();
    const now = Date.now();
    const lastSuccessAt = ok ? now : prev.lastSuccessAt;
    const latenciesMs = ok ? [...prev.latenciesMs, latencyMs].slice(-40) : prev.latenciesMs;
    const recentResults = [...prev.recentResults, ok].slice(-40);
    const outageLog = !ok
      ? [{ ts: now, provider, symbol, error: error ?? "Fetch error" }, ...prev.outageLog].slice(0, 50)
      : prev.outageLog;
    set({
      lastSuccessAt,
      latenciesMs,
      recentResults,
      outageLog,
      report: computeReport({ lastSuccessAt, latenciesMs, recentResults }),
    });
  },

  refreshHealth: () => {
    const s = get();
    set({ report: computeReport(s) });
  },
}));
