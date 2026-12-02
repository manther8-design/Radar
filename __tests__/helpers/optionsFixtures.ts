import { parseOcc } from "@/lib/options/occ";
import type { OptionChainRow, OptionContractRef, OptionTrade, OptionQuote, UnderlyingContext } from "@/lib/options/types";

/** Monday 2026-03-02 15:00 UTC (10:00 ET) — deterministic test clock. */
export const T0 = Date.UTC(2026, 2, 2, 15, 0, 0);
export const MIN = 60_000;

export function contract(id = "O:XYZ260320C00025000"): OptionContractRef {
  const c = parseOcc(id);
  if (!c) throw new Error("bad fixture id");
  return c;
}

export function chainRow(c: OptionContractRef, t: number, o: Partial<{ dayVolume: number; oi: number; bid: number; ask: number; iv: number; delta: number; last: number; underlying: number }> = {}): OptionChainRow {
  const bid = o.bid ?? 0.2, ask = o.ask ?? 0.22;
  return {
    contract: c, timestamp: t, dayVolume: o.dayVolume ?? 0, openInterest: o.oi ?? 2_000, impliedVolatility: o.iv ?? 0.6,
    greeks: { delta: o.delta ?? 0.25, gamma: 0.05, theta: -0.01, vega: 0.02 },
    lastTrade: o.last ? { price: o.last, size: 1, timestamp: t } : null,
    quote: { contractId: c.id, timestamp: t, bid, ask, bidSize: 50, askSize: 50, source: "test" },
    underlyingPrice: o.underlying ?? 24, source: "test",
  };
}

export function quote(c: OptionContractRef, t: number, bid: number, ask: number): OptionQuote {
  return { contractId: c.id, timestamp: t, bid, ask, bidSize: 50, askSize: 50, source: "test" };
}

let seq = 0;
export function trade(c: OptionContractRef, t: number, price: number, size: number): OptionTrade {
  return { contractId: c.id, timestamp: t, price, size, sequence: ++seq, source: "test" };
}

export function underlying(symbol: string, t: number, o: Partial<UnderlyingContext> & { flowImb?: number } = {}): UnderlyingContext {
  const imb = o.flowImb ?? 0.3;
  return {
    symbol, timestamp: t, price: o.price ?? 24.5, changePct: o.changePct ?? 1.2, relativeVolume: o.relativeVolume ?? 2,
    flow: o.flow === undefined ? { imbalance60: imb, imbalance300: imb, deltaVelocity: 50, volumeMultiple: 2, accumulation: "POTENTIAL", distribution: "NONE", absorptionSide: "none", largeBuys: 3, largeSells: 0, dataConfidence: 85 } : o.flow,
    resistance: o.resistance ?? 24.6, support: o.support ?? 23,
  };
}
