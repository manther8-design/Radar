"use client";
/** Persisted daily Top-10 board (one trading day + 10-day archive). */
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { emptyBoard, updateTopBoard, type BoardEvent, type TopBoardState } from "@/lib/options/topBoard";
import type { AnalystView } from "@/lib/options/analyst";
import type { EntrySignal } from "@/lib/options/entrySignal";
import type { TopEntry } from "@/lib/options/topBoard";

interface TopBoardStore {
  board: TopBoardState;
  /** Send board changes to Telegram (when Telegram is configured). */
  telegramOn: boolean;
  /** Latest full analysis list (not persisted) for "why not" lookups. */
  latest: AnalystView[];
  /** Dollar risk per trade used for position sizing. */
  riskDollars: number;
  apply: (views: AnalystView[], now: number, date: string) => BoardEvent[];
  /** Store the latest entry signals; returns entries that just turned GO. */
  applySignals: (signals: Record<string, EntrySignal>, now: number) => TopEntry[];
  setRiskDollars: (v: number) => void;
  setTelegram: (on: boolean) => void;
  reset: () => void;
}

export const useTopBoardStore = create<TopBoardStore>()(
  persist(
    (set, get) => ({
      board: emptyBoard(""),
      telegramOn: true,
      latest: [],
      apply: (views, now, date) => {
        const { state, events } = updateTopBoard(get().board, views, now, date);
        set({ board: state, latest: views.slice(0, 60) });
        return events;
      },
      riskDollars: 100,
      applySignals: (signals, now) => {
        const fired: TopEntry[] = [];
        const entries = get().board.entries.map((e) => {
          const sig = signals[e.id];
          if (!sig) return e;
          const next: TopEntry = { ...e, signal: sig };
          if (sig.state === "GO" && !e.goAt) {
            next.goAt = now;
            next.goAsk = e.ask ?? e.lastMid;
            next.maxMidSinceGo = e.lastMid;
            fired.push(next);
          }
          return next;
        });
        set((s) => ({ board: { ...s.board, entries } }));
        return fired;
      },
      setRiskDollars: (v) => set({ riskDollars: Math.max(10, Math.min(100_000, Math.round(v) || 100)) }),
      setTelegram: (on) => set({ telegramOn: on }),
      reset: () => set((s) => ({ board: { ...emptyBoard(s.board.date), archive: s.board.archive } })),
    }),
    {
      name: "oft-top10-v1",
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (s) => ({ board: s.board, telegramOn: s.telegramOn, riskDollars: s.riskDollars }),
    },
  ),
);
