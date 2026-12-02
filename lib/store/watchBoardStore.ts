import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { STOCK_SYMBOLS } from "@/lib/config/venues";

/** Default twenty US equities for the full watch monitor. */
export const DEFAULT_WATCH_SYMBOLS = STOCK_SYMBOLS.slice(0, 20) as string[];

export const WATCH_SLOTS = 20;
/** Upper bound when the user adds symbols beyond the default twenty (Yahoo/Alpaca budgets). */
export const MAX_WATCH_SYMBOLS = 40;
export const WARMUP_TARGET = 60;
export const WARMUP_NOTIFY_AT = 30;

interface WatchBoardStore {
  symbols: string[];
  setSlot: (index: number, symbol: string) => void;
  setSymbols: (symbols: string[]) => void;
  /** Append a symbol (ignored if present or at MAX_WATCH_SYMBOLS). Returns an error message or null. */
  addSymbol: (symbol: string) => string | null;
  removeSymbol: (index: number) => void;
  resetDefaults: () => void;
}

export function isValidWatchSymbol(sym: string): boolean {
  return /^[A-Z^][A-Z0-9.=^-]{0,11}$/.test(sym);
}

/** Cleans the list (upper-case, valid, unique, ≤ MAX_WATCH_SYMBOLS). Empty → the default twenty. */
function padSymbols(symbols: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of symbols) {
    const x = String(raw).toUpperCase().trim();
    if (!x || seen.has(x) || !isValidWatchSymbol(x)) continue;
    seen.add(x);
    cleaned.push(x);
    if (cleaned.length >= MAX_WATCH_SYMBOLS) break;
  }
  return cleaned.length ? cleaned : [...DEFAULT_WATCH_SYMBOLS];
}

export const useWatchBoardStore = create<WatchBoardStore>()(
  persist(
    (set) => ({
      symbols: [...DEFAULT_WATCH_SYMBOLS],
      setSlot: (index, symbol) =>
        set((s) => {
          const next = padSymbols(s.symbols);
          if (index < 0 || index >= next.length) return s;
          const sym = symbol.toUpperCase().trim();
          if (!isValidWatchSymbol(sym) || next.some((x, i) => x === sym && i !== index)) return s;
          next[index] = sym;
          return { symbols: next };
        }),
      addSymbol: (symbol) => {
        const sym = symbol.toUpperCase().trim();
        if (!isValidWatchSymbol(sym)) return "رمز غير صالح";
        const cur = useWatchBoardStore.getState().symbols;
        if (cur.includes(sym)) return `${sym} موجود بالفعل`;
        if (cur.length >= MAX_WATCH_SYMBOLS) return `الحد الأقصى ${MAX_WATCH_SYMBOLS} سهماً`;
        set({ symbols: [...cur, sym] });
        return null;
      },
      removeSymbol: (index) =>
        set((s) => {
          if (s.symbols.length <= 1 || index < 0 || index >= s.symbols.length) return s;
          return { symbols: s.symbols.filter((_, i) => i !== index) };
        }),
      setSymbols: (symbols) => set({ symbols: padSymbols(symbols) }),
      resetDefaults: () => set({ symbols: [...DEFAULT_WATCH_SYMBOLS] }),
    }),
    {
      name: "oft-watch-board",
      version: 3,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (s) => ({ symbols: s.symbols }),
      migrate: (persisted) => {
        const raw = (persisted ?? {}) as { symbols?: string[] };
        return { symbols: padSymbols(raw.symbols ?? []) };
      },
    },
  ),
);
