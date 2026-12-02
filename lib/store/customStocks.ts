import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { isValidStockSymbol, normalizeStockSymbol } from "@/lib/config/venues";

interface CustomStocksStore {
  symbols: string[];
  add: (symbol: string) => string | null;
  remove: (symbol: string) => void;
}

/** User-added US tickers persist in the browser. */
export const useCustomStocks = create<CustomStocksStore>()(
  persist(
    (set, get) => ({
      symbols: [],
      add: (raw) => {
        const symbol = normalizeStockSymbol(raw);
        if (!isValidStockSymbol(symbol)) return null;
        if (get().symbols.includes(symbol)) return symbol;
        set((s) => ({ symbols: [symbol, ...s.symbols].slice(0, 40) }));
        return symbol;
      },
      remove: (raw) => {
        const symbol = normalizeStockSymbol(raw);
        set((s) => ({ symbols: s.symbols.filter((x) => x !== symbol) }));
      },
    }),
    {
      name: "stockflow-custom-stocks",
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
    },
  ),
);
