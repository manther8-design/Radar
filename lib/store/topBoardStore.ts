"use client";
/** Persisted daily Top-10 board (one trading day + 10-day archive). */
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { emptyBoard, updateTopBoard, type BoardEvent, type TopBoardState } from "@/lib/options/topBoard";
import type { AnalystView } from "@/lib/options/analyst";

interface TopBoardStore {
  board: TopBoardState;
  /** Send board changes to Telegram (when Telegram is configured). */
  telegramOn: boolean;
  /** Latest full analysis list (not persisted) for "why not" lookups. */
  latest: AnalystView[];
  apply: (views: AnalystView[], now: number, date: string) => BoardEvent[];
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
      setTelegram: (on) => set({ telegramOn: on }),
      reset: () => set((s) => ({ board: { ...emptyBoard(s.board.date), archive: s.board.archive } })),
    }),
    {
      name: "oft-top10-v1",
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (s) => ({ board: s.board, telegramOn: s.telegramOn }),
    },
  ),
);
