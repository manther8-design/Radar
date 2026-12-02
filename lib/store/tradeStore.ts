import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import {
  applyPriceToPlan,
  buildTradePlan,
  closePlanManual,
  type TradePlan,
  type TradeSide,
} from "@/lib/engine/tradePlan";

const MAX_HISTORY = 40;

interface TradeStore {
  active: TradePlan | null;
  history: TradePlan[];
  autoOpenFromSignal: boolean;
  openPlan: (input: {
    symbol: string;
    side: TradeSide;
    entry: number;
    tickSize: number;
    atr?: number | null;
    source?: TradePlan["source"];
    note?: string;
  }) => TradePlan;
  tickPrice: (price: number) => void;
  closeActive: () => void;
  clearHistory: () => void;
  setAutoOpenFromSignal: (on: boolean) => void;
}

export const useTradeStore = create<TradeStore>()(
  persist(
    (set, get) => ({
      active: null,
      history: [],
      autoOpenFromSignal: false,

      openPlan: (input) => {
        const plan = buildTradePlan(input);
        const prev = get().active;
        set((s) => ({
          active: plan,
          history: prev ? [prev, ...s.history].slice(0, MAX_HISTORY) : s.history,
        }));
        return plan;
      },

      tickPrice: (price) => {
        const active = get().active;
        if (!active || active.status !== "open") return;
        const next = applyPriceToPlan(active, price);
        if (next === active) return;
        if (next.status === "closed") {
          set((s) => ({ active: null, history: [next, ...s.history].slice(0, MAX_HISTORY) }));
        } else {
          set({ active: next });
        }
      },

      closeActive: () => {
        const active = get().active;
        if (!active) return;
        const closed = closePlanManual(active);
        set((s) => ({ active: null, history: [closed, ...s.history].slice(0, MAX_HISTORY) }));
      },

      clearHistory: () => set({ history: [] }),
      setAutoOpenFromSignal: (autoOpenFromSignal) => set({ autoOpenFromSignal }),
    }),
    {
      name: "stockflow-trades",
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (s) => ({
        active: s.active,
        history: s.history,
        autoOpenFromSignal: s.autoOpenFromSignal,
      }),
    },
  ),
);
