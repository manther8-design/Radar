import { create } from "zustand";
import { EquityTradeFlowEngine, type TradeFlowSnapshot, type TradePrint } from "@/lib/engine/equityTradeFlow";
import { equityQuoteCache } from "@/lib/marketdata/quotes";
import type { SourceCoverage } from "@/lib/marketdata/dataConfidence";

interface EquityFlowState {
  snapshots: Record<string, TradeFlowSnapshot>;
  ingest: (trade: TradePrint) => void;
  clear: (symbol?: string) => void;
}

/** Minimum interval between UI snapshots per symbol (prints are still recorded at tick rate). */
const SNAPSHOT_INTERVAL_MS = 250;

/**
 * Coverage is NOT inferred from the provider name: Polygon/Massive can be IEX
 * (single venue) or SIP (consolidated) depending on plan. Declare it explicitly.
 */
export function coverageForSource(source: string | undefined, exchange?: string): SourceCoverage {
  // Alpaca reports its feed explicitly: IEX = one exchange, SIP = consolidated.
  if (source?.includes("alpaca")) return exchange === "SIP" ? "consolidated" : "single-venue";
  const declared = process.env.NEXT_PUBLIC_EQUITY_COVERAGE as SourceCoverage | undefined;
  if (declared && ["consolidated", "multi-venue", "single-venue", "unknown"].includes(declared)) return declared;
  if (source?.includes("finnhub")) return "multi-venue";
  if (source?.includes("demo")) return "single-venue";
  return "unknown";
}

const engines = new Map<string, EquityTradeFlowEngine>();
const lastEmit = new Map<string, number>();
const pending = new Map<string, ReturnType<typeof setTimeout>>();

export const useEquityFlowStore = create<EquityFlowState>((set) => {
  const emit = (symbol: string) => {
    const engine = engines.get(symbol);
    if (!engine) return;
    lastEmit.set(symbol, Date.now());
    pending.delete(symbol);
    const snapshot = engine.snapshot();
    set((state) => ({ snapshots: { ...state.snapshots, [symbol]: snapshot } }));
  };
  return {
    snapshots: {},
    ingest: (trade) => {
      const symbol = trade.symbol.toUpperCase();
      let engine = engines.get(symbol);
      if (!engine) {
        engine = new EquityTradeFlowEngine({ quoteCache: equityQuoteCache, coverage: coverageForSource(trade.source, trade.exchange) });
        engines.set(symbol, engine);
      }
      try {
        engine.record({ ...trade, symbol });
      } catch {
        return; // invalid print counted as rejected inside the engine
      }
      const since = Date.now() - (lastEmit.get(symbol) ?? 0);
      if (since >= SNAPSHOT_INTERVAL_MS) emit(symbol);
      else if (!pending.has(symbol)) pending.set(symbol, setTimeout(() => emit(symbol), SNAPSHOT_INTERVAL_MS - since));
    },
    clear: (symbol) => {
      if (symbol) {
        const key = symbol.toUpperCase();
        engines.delete(key);
        clearTimeout(pending.get(key));
        pending.delete(key);
        set((s) => { const next = { ...s.snapshots }; delete next[key]; return { snapshots: next }; });
      } else {
        engines.clear();
        pending.forEach((t) => clearTimeout(t));
        pending.clear();
        set({ snapshots: {} });
      }
    },
  };
});

/** Read-only access for other engines (e.g. options underlying confirmation). */
export function getEquityFlowSnapshot(symbol: string): TradeFlowSnapshot | undefined {
  return useEquityFlowStore.getState().snapshots[symbol.toUpperCase()];
}
