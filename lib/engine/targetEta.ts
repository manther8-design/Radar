import type { Timeframe } from "@/lib/types/market";
import type { TradeSide } from "@/lib/engine/tradePlan";

export interface TargetEta {
  reached: boolean;
  minBars: number;
  maxBars: number;
  unit: "minutes" | "hours" | "sessions";
  minValue: number;
  maxValue: number;
  label: string;
}


const TF_MINUTES: Record<Timeframe, number> = {
  "1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240, "1d": 1440,
};


/** A deliberately broad, heuristic target ETA; never presented as a forecast. */
export function estimateTargetEta(input: {
  currentPrice: number;
  targetPrice: number;
  atr: number;
  timeframe: Timeframe;
  side: TradeSide;
  trend: "up" | "down" | "chop";
}): TargetEta {
  const dir = input.side === "buy" ? 1 : -1;
  const distance = Math.max(0, dir * (input.targetPrice - input.currentPrice));
  if (distance === 0) return { reached: true, minBars: 0, maxBars: 0, unit: "minutes", minValue: 0, maxValue: 0, label: "وصل / تم تجاوزه" };
  const atr = Number.isFinite(input.atr) && input.atr > 0 ? input.atr : Math.max(input.currentPrice * 0.005, 0.01);
  const aligned = input.trend === (input.side === "buy" ? "up" : "down");
  // Expected directional progress per candle is only a fraction of ATR.
  const efficiency = input.trend === "chop" ? 0.20 : aligned ? 0.55 : 0.32;
  const minBars = Math.max(1, Math.ceil(distance / (atr * Math.min(0.7, efficiency * 1.35))));
  const maxBars = Math.max(minBars, Math.ceil(distance / (atr * Math.max(0.08, efficiency * 0.55))));
  const minutesPerBar = TF_MINUTES[input.timeframe];
  const totalMin = minBars * minutesPerBar;
  const totalMax = maxBars * minutesPerBar;
  let unit: TargetEta["unit"] = "minutes";
  let minValue = totalMin;
  let maxValue = totalMax;
  if (minutesPerBar >= 1440) {
    unit = "sessions";
    minValue = minBars;
    maxValue = maxBars;
  } else if (totalMin >= 60) {
    unit = "hours";
    minValue = Math.ceil(totalMin / 60);
    maxValue = Math.ceil(totalMax / 60);
  }
  const label = unit === "minutes" ? `${minValue}–${maxValue} دقيقة تقريبًا` : unit === "hours" ? `${minValue}–${maxValue} ساعة تقريبًا` : `${minValue}–${maxValue} جلسة تقريبًا`;
  return { reached: false, minBars, maxBars, unit, minValue, maxValue, label };
}


/** Progress toward a target from entry to target; clamped to 0..100. */
export function targetProgress(entry: number, current: number, target: number, side: TradeSide): number {
  const total = (side === "buy" ? target - entry : entry - target);
  if (!(total > 0)) return 0;
  const done = side === "buy" ? current - entry : entry - current;
  return Math.max(0, Math.min(100, (done / total) * 100));
}
