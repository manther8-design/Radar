// ============================================================
// TRADE PLAN
// Entry + stop + five targets. When TP1 hits, stop moves to
// breakeven (entry). Later TPs optionally trail the stop up.
// Pure logic — store/UI live in tradeStore + TradePlanPanel.
// ============================================================

export type TradeSide = "buy" | "sell";
export type TradeStatus = "open" | "closed";

export interface TradeTarget {
  index: number; // 1..5
  label: string;
  price: number;
  rr: number;
  hit: boolean;
  hitAt: number | null;
}

export interface TradePlan {
  id: string;
  symbol: string;
  side: TradeSide;
  status: TradeStatus;
  openedAt: number;
  closedAt: number | null;
  entry: number;
  /** Stop at open (never changes). */
  initialStop: number;
  /** Live stop — moves to entry on TP1, then trails. */
  stop: number;
  stopMovedToBe: boolean;
  /** How many targets have trailed the stop past BE. */
  trailedTo: number;
  targets: TradeTarget[];
  risk: number; // |entry - initialStop|
  source: "manual" | "scalp" | "swing";
  closeReason: "stop" | "tp5" | "manual" | null;
  note: string;
}

/** RR multiples for TP1…TP5 */
export const DEFAULT_TP_RR = [1, 2, 3, 4, 5] as const;

export function roundToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(tickSize) || tickSize <= 0) return price;
  return Math.round(price / tickSize) * tickSize;
}

export function buildTradePlan(input: {
  symbol: string;
  side: TradeSide;
  entry: number;
  tickSize: number;
  atr?: number | null;
  source?: TradePlan["source"];
  note?: string;
  tpRr?: readonly number[];
  /** Risk as ATR multiple (default 1.2). */
  atrMult?: number;
  /** Floor risk as fraction of price (default 0.15%). */
  minRiskPct?: number;
}): TradePlan {
  const entry = input.entry;
  const tick = Math.max(input.tickSize || 0.01, 1e-8);
  const atr = input.atr && input.atr > 0 ? input.atr : entry * 0.004;
  const atrMult = input.atrMult ?? 1.2;
  const minRiskPct = input.minRiskPct ?? 0.0015;
  const risk = Math.max(atr * atrMult, entry * minRiskPct, tick * 8);
  const dir = input.side === "buy" ? 1 : -1;
  const initialStop = roundToTick(entry - dir * risk, tick);
  const trueRisk = Math.abs(entry - initialStop) || risk;
  const rrList = input.tpRr ?? DEFAULT_TP_RR;

  const targets: TradeTarget[] = rrList.slice(0, 5).map((rr, i) => ({
    index: i + 1,
    label: `TP${i + 1}`,
    price: roundToTick(entry + dir * trueRisk * rr, tick),
    rr,
    hit: false,
    hitAt: null,
  }));

  return {
    id: `tp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    symbol: input.symbol,
    side: input.side,
    status: "open",
    openedAt: Date.now(),
    closedAt: null,
    entry: roundToTick(entry, tick),
    initialStop,
    stop: initialStop,
    stopMovedToBe: false,
    trailedTo: 0,
    targets,
    risk: trueRisk,
    source: input.source ?? "manual",
    closeReason: null,
    note: input.note ?? "",
  };
}

/**
 * Apply a live price print to an open plan.
 * - Marks targets as hit in order
 * - On TP1: move stop to entry (breakeven)
 * - On later TPs: trail stop to the previous target
 * - Closes if stop is tagged or TP5 completes
 */
export function applyPriceToPlan(plan: TradePlan, price: number, now = Date.now()): TradePlan {
  if (plan.status !== "open" || !Number.isFinite(price)) return plan;

  const buy = plan.side === "buy";
  let next: TradePlan = { ...plan, targets: plan.targets.map((t) => ({ ...t })) };

  // Hit targets
  for (const t of next.targets) {
    if (t.hit) continue;
    const reached = buy ? price >= t.price : price <= t.price;
    if (reached) {
      t.hit = true;
      t.hitAt = now;
    }
  }

  const hitCount = next.targets.filter((t) => t.hit).length;

  // TP1 → breakeven
  if (hitCount >= 1 && !next.stopMovedToBe) {
    next = { ...next, stop: next.entry, stopMovedToBe: true };
  }

  // Trail: after TPn (n>=2), stop moves to TP(n-1)
  if (hitCount >= 2) {
    const trailIdx = hitCount - 2; // 0-based index of previous target
    if (trailIdx >= next.trailedTo) {
      const trailPrice = next.targets[trailIdx]?.price;
      if (trailPrice != null) {
        const improved = buy ? trailPrice > next.stop : trailPrice < next.stop;
        if (improved || !next.stopMovedToBe) {
          next = { ...next, stop: trailPrice, trailedTo: trailIdx + 1, stopMovedToBe: true };
        } else {
          next = { ...next, trailedTo: trailIdx + 1 };
        }
      }
    }
  }

  // Stop out
  const stopped = buy ? price <= next.stop : price >= next.stop;
  if (stopped) {
    return {
      ...next,
      status: "closed",
      closedAt: now,
      closeReason: "stop",
    };
  }

  // All targets done
  if (hitCount >= next.targets.length) {
    return {
      ...next,
      status: "closed",
      closedAt: now,
      closeReason: "tp5",
    };
  }

  return next;
}

export function closePlanManual(plan: TradePlan, now = Date.now()): TradePlan {
  if (plan.status !== "open") return plan;
  return { ...plan, status: "closed", closedAt: now, closeReason: "manual" };
}

export function unrealizedR(plan: TradePlan, price: number): number | null {
  if (!Number.isFinite(price) || plan.risk <= 0) return null;
  const dir = plan.side === "buy" ? 1 : -1;
  return (dir * (price - plan.entry)) / plan.risk;
}
