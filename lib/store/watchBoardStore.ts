import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { STOCK_SYMBOLS } from "@/lib/config/venues";

/** Default twenty US equities for the full watch monitor. */
export const DEFAULT_WATCH_SYMBOLS = STOCK_SYMBOLS.slice(0, 20) as string[];

export const WATCH_SLOTS = 20;
export const WARMUP_TARGET = 60;
export const WARMUP_NOTIFY_AT = 30;

interface WatchBoardStore {
  symbols: string[];
  setSlot: (index: number, symbol: string) => void;
  setSymbols: (symbols: string[]) => void;
  resetDefaults: () => void;
}

function padSymbols(symbols: string[]): string[] {
  const cleaned = symbols
    .map((x) => x.toUpperCase().trim())
    .filter(Boolean)
    .slice(0, WATCH_SLOTS);
  while (cleaned.length < WATCH_SLOTS) {
    cleaned.push(DEFAULT_WATCH_SYMBOLS[cleaned.length] ?? `SLOT${cleaned.length + 1}`);
  }
  return cleaned;
}

export const useWatchBoardStore = create<WatchBoardStore>()(
  persist(
    (set) => ({
      symbols: [...DEFAULT_WATCH_SYMBOLS],
      setSlot: (index, symbol) =>
        set((s) => {
          if (index < 0 || index >= WATCH_SLOTS) return s;
          const next = padSymbols(s.symbols);
          next[index] = symbol.toUpperCase().trim();
          return { symbols: next };
        }),
      setSymbols: (symbols) => set({ symbols: padSymbols(symbols) }),
      resetDefaults: () => set({ symbols: [...DEFAULT_WATCH_SYMBOLS] }),
    }),
    {
      name: "oft-watch-board",
      version: 2,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (s) => ({ symbols: s.symbols }),
      migrate: (persisted) => {
        const raw = (persisted ?? {}) as { symbols?: string[] };
        return { symbols: padSymbols(raw.symbols ?? []) };
      },
    },
  ),
);
