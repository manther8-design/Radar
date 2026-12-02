// ============================================================
// ALERTS
// A stateful monitor that turns successive market snapshots into
// discrete alert events. Pure logic: delivery (toast, sound, browser
// notification) lives in hooks/useAlerts.
// ============================================================

import type { FlowBar, NormalizedLiquidation, NormalizedTrade } from "@/lib/types/market";
import type { MicroEvent } from "@/lib/engine/microstructure";

export type AlertRuleId =
  | "tradeSignal"
  | "swingSignal"
  | "preWave"
  | "crashCatch"
  | "smartMoney"
  | "warmup"
  | "vwapCross"
  | "valueAreaCross"
  | "volumeZ"
  | "stackedImbalance"
  | "blockPrint"
  | "cvdDivergence"
  | "liquidation"
  | "absorption"
  | "iceberg";

export type SignalHorizon = "scalp" | "swing" | "wave";

export interface AlertSettings {
  rules: Record<AlertRuleId, boolean>;
  volumeZThreshold: number; // σ
  /** Min absolute volume-z that can contribute to a trade signal. */
  signalVolumeZ: number;
  /** Min confluence hits (of 5) required to fire BUY / SELL. */
  signalMinScore: number;
  /** Min confluence for swing / session signal (of 5). */
  swingMinScore: number;
  /** Preferred banner horizon. */
  signalHorizon: SignalHorizon;
  blockPrintRatio: number; // × session average print
  liquidationNotional: number; // quote units
  cooldownSec: number; // per rule (and per level for crosses)
  sound: boolean;
  /** On-screen pop-up cards (bottom-right). Alerts are still logged in the bell menu when off. */
  toasts: boolean;
  notifications: boolean;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  rules: {
    tradeSignal: true,
    swingSignal: true,
    preWave: true,
    crashCatch: true,
    smartMoney: true,
    warmup: true,
    vwapCross: false,
    valueAreaCross: false,
    volumeZ: true,
    stackedImbalance: true,
    blockPrint: false,
    cvdDivergence: false,
    liquidation: false,
    absorption: false,
    iceberg: false,
  },
  volumeZThreshold: 3,
  signalVolumeZ: 1.5,
  /** Raised from 2 → fewer noisy scalp flips; impulse path can still fire early. */
  signalMinScore: 3,
  swingMinScore: 3,
  signalHorizon: "wave",
  blockPrintRatio: 20,
  liquidationNotional: 250_000,
  cooldownSec: 30,
  sound: true,
  toasts: false,
  notifications: false,
};

export type AlertTone = "buy" | "sell" | "warn" | "neutral";

export interface AlertEvent {
  id: string;
  rule: AlertRuleId;
  time: number;
  /** Full sentence, used for system notifications. */
  title: string;
  /** Short label for the toast's headline ("Above VWAP", "Block buy"). */
  headline: string;
  /** The key number, shown large in mono ("28×", "+3.4σ", "$512K"). */
  figure?: string;
  /** Supporting detail in one line. */
  body: string;
  tone: AlertTone;
}

export const ALERT_RULE_LABEL: Record<AlertRuleId, string> = {
  tradeSignal: "Scalp signal",
  swingSignal: "Swing signal",
  preWave: "Pre-wave sniper",
  crashCatch: "Crash Catch (dump/rocket)",
  smartMoney: "Smart Money (sweep playbook)",
  warmup: "Warmup 30/60",
  vwapCross: "VWAP",
  valueAreaCross: "Value area",
  volumeZ: "Volume",
  stackedImbalance: "Imbalance",
  blockPrint: "Block print",
  cvdDivergence: "CVD",
  liquidation: "Liquidation",
  absorption: "Absorption",
  iceberg: "Iceberg",
};

export type TradeBias = "buy" | "sell" | "wait";

export interface TradeSignalState {
  bias: TradeBias;
  /** Hits for the winning side (0–5). */
  score: number;
  reasons: string[];
  price: number | null;
  vwap: number | null;
  horizon?: SignalHorizon;
  /** Suggested hold / invalidation for the trader. */
  holdHint?: string;
}

export interface StackedRun {
  dir: "buy" | "sell";
  start: number;
  end: number;
}

export interface AlertSnapshot {
  now: number;
  price: number | null;
  vwap: number | null;
  vah: number | null;
  val: number | null;
  sessionOpen: number | null;
  sessionTrades: number;
  averagePrint: number;
  /** Net buy − sell volume over the recent flow window (≈30–60s). */
  flowDelta: number;
  /** Buy share of volume in that window, 0–1. */
  buyShare: number;
  /** Session-long buy − sell volume. */
  sessionDelta: number;
  /** Session buy share 0–1. */
  sessionBuyShare: number;
  /** CVD change over ~15 minutes of 1s flow bars. */
  cvdTrend: number;
  /** Short-window price velocity in basis points (~10s). */
  priceVelocityBps: number;
  /** Latest bar range / recent ATR proxy (≥1 = expansion). */
  rangeExpansion: number;
  /** Change in flow delta vs prior window (acceleration). */
  deltaAccel: number;
  /** z-score of the latest completed volume bar, and that bar's open time. */
  volumeZ: { z: number; time: number } | null;
  /** Stacked-imbalance runs in the live candle. */
  stacked: { candleOpen: number; runs: StackedRun[] } | null;
  divergence: "bullish" | "bearish" | null;
  newTrades: NormalizedTrade[];
  newLiquidations: NormalizedLiquidation[];
  newMicro: MicroEvent[];
  format: (price: number) => string;
}

/** Crossing alerts need this much session history so start-up noise doesn't fire. */
export const ALERT_WARMUP_TRADES = 50;
const EVENT_COOLDOWN_MS = 5_000; // block prints / liquidations: collapse bursts

let nextId = 0;

/** Score a confluence trade signal from order-flow inputs (pure). */
export function scoreTradeSignal(
  s: Pick<
    AlertSnapshot,
    "price" | "vwap" | "sessionTrades" | "flowDelta" | "buyShare" | "volumeZ" | "stacked" | "divergence"
  > &
    Partial<Pick<AlertSnapshot, "priceVelocityBps" | "rangeExpansion" | "deltaAccel">>,
  opts: { signalVolumeZ?: number; signalMinScore?: number; warmupTrades?: number } = {},
): TradeSignalState {
  const minZ = opts.signalVolumeZ ?? DEFAULT_ALERT_SETTINGS.signalVolumeZ;
  const minScore = opts.signalMinScore ?? DEFAULT_ALERT_SETTINGS.signalMinScore;
  const warmup = opts.warmupTrades ?? 20;
  const empty: TradeSignalState = {
    bias: "wait",
    score: 0,
    reasons: s.sessionTrades < warmup ? ["Warming up…"] : ["No confluence yet"],
    price: s.price,
    vwap: s.vwap,
  };
  if (s.price === null || s.sessionTrades < warmup) return empty;

  let buy = 0;
  let sell = 0;
  const buyReasons: string[] = [];
  const sellReasons: string[] = [];

  const velocity = s.priceVelocityBps ?? 0;
  const expansion = s.rangeExpansion ?? 0;
  const accel = s.deltaAccel ?? 0;
  // Vertical impulse: velocity + expansion can score without waiting on VWAP lag.
  const violentUp = velocity >= 8 && expansion >= 1.4 && (s.flowDelta > 0 || accel > 0);
  const violentDown = velocity <= -8 && expansion >= 1.4 && (s.flowDelta < 0 || accel < 0);
  if (violentUp) {
    buy += 2;
    buyReasons.push(`Impulse +${velocity.toFixed(1)} bps`);
  } else if (violentDown) {
    sell += 2;
    sellReasons.push(`Impulse ${velocity.toFixed(1)} bps`);
  } else if (velocity >= 4 && s.flowDelta > 0) {
    buy += 1;
    buyReasons.push(`Velocity +${velocity.toFixed(1)} bps`);
  } else if (velocity <= -4 && s.flowDelta < 0) {
    sell += 1;
    sellReasons.push(`Velocity ${velocity.toFixed(1)} bps`);
  }

  if (s.vwap !== null && Number.isFinite(s.vwap) && s.vwap > 0) {
    if (s.price > s.vwap) {
      buy += 1;
      buyReasons.push("Above VWAP");
    } else if (s.price < s.vwap) {
      sell += 1;
      sellReasons.push("Below VWAP");
    }
  }

  if (s.flowDelta > 0) {
    buy += 1;
    buyReasons.push("Positive delta");
  } else if (s.flowDelta < 0) {
    sell += 1;
    sellReasons.push("Negative delta");
  }

  if (s.buyShare >= 0.55) {
    buy += 1;
    buyReasons.push(`${(s.buyShare * 100).toFixed(0)}% buy tape`);
  } else if (s.buyShare > 0 && s.buyShare <= 0.45) {
    sell += 1;
    sellReasons.push(`${((1 - s.buyShare) * 100).toFixed(0)}% sell tape`);
  }

  if (s.volumeZ && s.volumeZ.z >= minZ) {
    if (s.flowDelta >= 0) {
      buy += 1;
      buyReasons.push(`Volume +${s.volumeZ.z.toFixed(1)}σ`);
    } else {
      sell += 1;
      sellReasons.push(`Volume +${s.volumeZ.z.toFixed(1)}σ`);
    }
  }

  const hasBuyStack = s.stacked?.runs.some((r) => r.dir === "buy") ?? false;
  const hasSellStack = s.stacked?.runs.some((r) => r.dir === "sell") ?? false;
  if (hasBuyStack) {
    buy += 1;
    buyReasons.push("Buy stack");
  }
  if (hasSellStack) {
    sell += 1;
    sellReasons.push("Sell stack");
  }

  if (s.divergence === "bullish") {
    buy += 1;
    buyReasons.push("Bullish CVD div");
  } else if (s.divergence === "bearish") {
    sell += 1;
    sellReasons.push("Bearish CVD div");
  }

  // Impulse path: allow early fire at minScore-1 when violent velocity present.
  const effectiveMin = violentUp || violentDown ? Math.max(2, minScore - 1) : minScore;
  const scoreCap = 6;

  if (buy >= effectiveMin && buy > sell) {
    return {
      bias: "buy",
      score: Math.min(scoreCap, buy),
      reasons: buyReasons,
      price: s.price,
      vwap: s.vwap,
      horizon: "scalp",
      holdHint: violentUp
        ? "Impulse scalp · trail under last swing"
        : "Scalp · exit on VWAP flip or delta fade",
    };
  }
  if (sell >= effectiveMin && sell > buy) {
    return {
      bias: "sell",
      score: Math.min(scoreCap, sell),
      reasons: sellReasons,
      price: s.price,
      vwap: s.vwap,
      horizon: "scalp",
      holdHint: violentDown
        ? "Impulse scalp · trail over last swing"
        : "Scalp · exit on VWAP flip or delta fade",
    };
  }
  const leading = buy >= sell ? buyReasons : sellReasons;
  return {
    bias: "wait",
    score: Math.max(buy, sell),
    reasons: leading.length ? leading : empty.reasons,
    price: s.price,
    vwap: s.vwap,
    horizon: "scalp",
  };
}

/** Pure impulse detector for the arbiter (velocity-first vertical path). */
export function scoreImpulse(
  s: Pick<AlertSnapshot, "priceVelocityBps" | "rangeExpansion" | "deltaAccel" | "flowDelta" | "buyShare" | "volumeZ">,
): { side: TradeBias; score: number; reason: string } | null {
  const v = s.priceVelocityBps ?? 0;
  const exp = s.rangeExpansion ?? 0;
  const accel = s.deltaAccel ?? 0;
  let score = 0;
  const reasons: string[] = [];
  if (Math.abs(v) >= 8 && exp >= 1.35) {
    score += 2;
    reasons.push(`${v >= 0 ? "+" : ""}${v.toFixed(1)} bps · ${exp.toFixed(1)}× range`);
  } else if (Math.abs(v) >= 5 && exp >= 1.2) {
    score += 1;
    reasons.push(`${v >= 0 ? "+" : ""}${v.toFixed(1)} bps`);
  } else return null;

  const up = v > 0 && (s.flowDelta > 0 || accel > 0 || s.buyShare >= 0.52);
  const down = v < 0 && (s.flowDelta < 0 || accel < 0 || s.buyShare <= 0.48);
  if (s.volumeZ && s.volumeZ.z >= 1.8) {
    score += 1;
    reasons.push(`vol +${s.volumeZ.z.toFixed(1)}σ`);
  }
  if (!up && !down) return null;
  return {
    side: up ? "buy" : "sell",
    score,
    reason: reasons.join(" · "),
  };
}

/**
 * Session / swing confluence — slower, stickier bias for holding a position
 * through a larger move (minutes–hours of the RTH session).
 */
export function scoreSwingSignal(
  s: Pick<
    AlertSnapshot,
    | "price"
    | "vwap"
    | "vah"
    | "val"
    | "sessionOpen"
    | "sessionTrades"
    | "sessionDelta"
    | "sessionBuyShare"
    | "cvdTrend"
    | "divergence"
  >,
  opts: { swingMinScore?: number; warmupTrades?: number } = {},
): TradeSignalState {
  const minScore = opts.swingMinScore ?? DEFAULT_ALERT_SETTINGS.swingMinScore;
  const warmup = opts.warmupTrades ?? 80;
  const empty: TradeSignalState = {
    bias: "wait",
    score: 0,
    reasons: s.sessionTrades < warmup ? ["Building session…"] : ["No swing confluence"],
    price: s.price,
    vwap: s.vwap,
    horizon: "swing",
    holdHint: "Wait for 3/5 session factors",
  };
  if (s.price === null || s.sessionTrades < warmup) return empty;

  let buy = 0;
  let sell = 0;
  const buyReasons: string[] = [];
  const sellReasons: string[] = [];

  // 1) Meaningful distance from session VWAP (≥ 0.05%)
  if (s.vwap && s.vwap > 0) {
    const dist = (s.price - s.vwap) / s.vwap;
    if (dist >= 0.0005) {
      buy += 1;
      buyReasons.push(`+${(dist * 100).toFixed(2)}% vs VWAP`);
    } else if (dist <= -0.0005) {
      sell += 1;
      sellReasons.push(`${(dist * 100).toFixed(2)}% vs VWAP`);
    }
  }

  // 2) Session open bias
  if (s.sessionOpen && s.sessionOpen > 0) {
    if (s.price > s.sessionOpen) {
      buy += 1;
      buyReasons.push("Above session open");
    } else if (s.price < s.sessionOpen) {
      sell += 1;
      sellReasons.push("Below session open");
    }
  }

  // 3) Session tape / delta
  if (s.sessionDelta > 0 && s.sessionBuyShare >= 0.52) {
    buy += 1;
    buyReasons.push(`Session ${(s.sessionBuyShare * 100).toFixed(0)}% buy`);
  } else if (s.sessionDelta < 0 && s.sessionBuyShare <= 0.48) {
    sell += 1;
    sellReasons.push(`Session ${((1 - s.sessionBuyShare) * 100).toFixed(0)}% sell`);
  }

  // 4) Value area location — exclusive with VWAP distance when inside VA
  //    (avoids double-counting the same VWAP relation).
  const insideVA =
    s.vah != null &&
    s.val != null &&
    s.price <= s.vah &&
    s.price >= s.val;
  if (s.vah != null && s.price > s.vah) {
    buy += 1;
    buyReasons.push("Above VAH");
  } else if (s.val != null && s.price < s.val) {
    sell += 1;
    sellReasons.push("Below VAL");
  } else if (insideVA) {
    // Only award mid-VA if VWAP distance factor did NOT already fire (≥0.05%).
    const dist = s.vwap && s.vwap > 0 ? (s.price - s.vwap) / s.vwap : 0;
    if (Math.abs(dist) < 0.0005) {
      if (s.vwap && s.price > s.vwap) {
        buy += 1;
        buyReasons.push("VA mid · bid side");
      } else if (s.vwap && s.price < s.vwap) {
        sell += 1;
        sellReasons.push("VA mid · offer side");
      }
    }
  }

  // 5) Longer CVD trend (~15m)
  if (s.cvdTrend > 0) {
    buy += 1;
    buyReasons.push("CVD rising 15m");
  } else if (s.cvdTrend < 0) {
    sell += 1;
    sellReasons.push("CVD falling 15m");
  }

  // Bonus: structural divergence agrees with swing
  if (s.divergence === "bullish") {
    buy += 1;
    buyReasons.push("Bullish CVD div");
  } else if (s.divergence === "bearish") {
    sell += 1;
    sellReasons.push("Bearish CVD div");
  }

  if (buy >= minScore && buy > sell) {
    return {
      bias: "buy",
      score: Math.min(5, buy),
      reasons: buyReasons,
      price: s.price,
      vwap: s.vwap,
      horizon: "swing",
      holdHint: "Hold · exit if close back under VWAP + session open",
    };
  }
  if (sell >= minScore && sell > buy) {
    return {
      bias: "sell",
      score: Math.min(5, sell),
      reasons: sellReasons,
      price: s.price,
      vwap: s.vwap,
      horizon: "swing",
      holdHint: "Hold · exit if close back over VWAP + session open",
    };
  }
  const leading = buy >= sell ? buyReasons : sellReasons;
  return {
    bias: "wait",
    score: Math.max(buy, sell),
    reasons: leading.length ? leading : empty.reasons,
    price: s.price,
    vwap: s.vwap,
    horizon: "swing",
    holdHint: empty.holdHint,
  };
}

const IDLE: TradeSignalState = {
  bias: "wait",
  score: 0,
  reasons: ["Warming up…"],
  price: null,
  vwap: null,
};

export class AlertMonitor {
  private sides = new Map<string, number>();
  private lastFired = new Map<string, number>();
  private stackSeen = new Map<number, StackedRun[]>();
  private lastZBar = 0;
  private lastDivergence: AlertSnapshot["divergence"] = null;
  private lastTradeBias: TradeBias = "wait";
  private lastSwingBias: TradeBias = "wait";
  /** Latest scalp signal. */
  liveSignal: TradeSignalState = { ...IDLE, horizon: "scalp" };
  /** Latest swing / session signal. */
  liveSwingSignal: TradeSignalState = { ...IDLE, horizon: "swing" };

  reset(): void {
    this.sides.clear();
    this.lastFired.clear();
    this.stackSeen.clear();
    this.lastZBar = 0;
    this.lastDivergence = null;
    this.lastTradeBias = "wait";
    this.lastSwingBias = "wait";
    this.liveSignal = { ...IDLE, horizon: "scalp" };
    this.liveSwingSignal = { ...IDLE, horizon: "swing" };
  }

  evaluate(s: AlertSnapshot, settings: AlertSettings): AlertEvent[] {
    const out: AlertEvent[] = [];
    const rules = settings.rules;
    const cooldown = settings.cooldownSec * 1000;
    const fire = (key: string, cooldownMs: number, event: Omit<AlertEvent, "id" | "time">) => {
      const last = this.lastFired.get(key);
      if (last !== undefined && s.now - last < cooldownMs) return;
      this.lastFired.set(key, s.now);
      out.push({ ...event, id: `alert-${++nextId}`, time: s.now });
    };

    // ── Scalp confluence (short) ──
    this.liveSignal = scoreTradeSignal(s, {
      signalVolumeZ: settings.signalVolumeZ,
      signalMinScore: settings.signalMinScore,
    });
    if (rules.tradeSignal) {
      const bias = this.liveSignal.bias;
      if (bias !== "wait" && bias !== this.lastTradeBias) {
        fire(`tradeSignal:${bias}`, cooldown, {
          rule: "tradeSignal",
          title: `SCALP ${bias === "buy" ? "BUY" : "SELL"} · ${this.liveSignal.score}/5`,
          headline: bias === "buy" ? "SCALP BUY" : "SCALP SELL",
          figure: `${this.liveSignal.score}/5`,
          body: this.liveSignal.reasons.slice(0, 3).join(" · "),
          tone: bias,
        });
      }
      this.lastTradeBias = bias;
    }

    // ── Swing / session confluence (longer hold) ──
    this.liveSwingSignal = scoreSwingSignal(s, { swingMinScore: settings.swingMinScore });
    if (rules.swingSignal) {
      const bias = this.liveSwingSignal.bias;
      // Stickier: 5-minute minimum between swing flips
      const swingCooldown = Math.max(cooldown, 5 * 60_000);
      if (bias !== "wait" && bias !== this.lastSwingBias) {
        fire(`swingSignal:${bias}`, swingCooldown, {
          rule: "swingSignal",
          title: `SWING ${bias === "buy" ? "BUY" : "SELL"} · ${this.liveSwingSignal.score}/5`,
          headline: bias === "buy" ? "SWING BUY" : "SWING SELL",
          figure: `${this.liveSwingSignal.score}/5`,
          body: [
            this.liveSwingSignal.reasons.slice(0, 2).join(" · "),
            this.liveSwingSignal.holdHint,
          ]
            .filter(Boolean)
            .join(" · "),
          tone: bias,
        });
      }
      // Sticky hold — clear on structural invalidation, not just regex on reasons.
      if (bias !== "wait") this.lastSwingBias = bias;
      else if (this.lastSwingBias !== "wait") {
        const sticky = this.lastSwingBias;
        const throughVwap =
          s.vwap != null &&
          s.vwap > 0 &&
          ((sticky === "buy" && s.price !== null && s.price < s.vwap) ||
            (sticky === "sell" && s.price !== null && s.price > s.vwap));
        const cvdFlip =
          (sticky === "buy" && s.cvdTrend < 0) || (sticky === "sell" && s.cvdTrend > 0);
        const oppositeReasons =
          sticky === "buy"
            ? this.liveSwingSignal.reasons.some((r) => /below|sell|falling|VAL/i.test(r))
            : this.liveSwingSignal.reasons.some((r) => /above|buy|rising|VAH/i.test(r));
        const velocityAgainst =
          (sticky === "buy" && (s.priceVelocityBps ?? 0) <= -6) ||
          (sticky === "sell" && (s.priceVelocityBps ?? 0) >= 6);
        const clear =
          (throughVwap && cvdFlip) ||
          (oppositeReasons && this.liveSwingSignal.score >= settings.swingMinScore) ||
          velocityAgainst;
        if (clear) {
          this.lastSwingBias = "wait";
        } else {
          this.liveSwingSignal = {
            ...this.liveSwingSignal,
            bias: sticky,
            holdHint:
              sticky === "buy"
                ? "Holding long · invalidation: under VWAP + CVD fade"
                : "Holding short · invalidation: over VWAP + CVD fade",
            reasons:
              this.liveSwingSignal.reasons.length > 0
                ? this.liveSwingSignal.reasons
                : ["Sticky swing bias"],
          };
        }
      }
    }

    // ── Level crosses (state is tracked even while a rule is off) ──
    const warm = s.sessionTrades >= ALERT_WARMUP_TRADES;
    const cross = (key: string, level: number | null, name: string, enabled: boolean, rule: AlertRuleId) => {
      if (s.price === null || level === null || !Number.isFinite(level)) return;
      const side = Math.sign(s.price - level);
      if (side === 0) return; // touching the level keeps the previous side
      const previous = this.sides.get(key);
      this.sides.set(key, side);
      if (!enabled || !warm || previous === undefined || previous === side) return;
      fire(key, cooldown, {
        rule,
        title: `Price crossed ${side > 0 ? "above" : "below"} ${name}`,
        headline: `${side > 0 ? "Above" : "Below"} ${name}`,
        figure: s.format(s.price),
        body: `${name} ${s.format(level)}`,
        tone: side > 0 ? "buy" : "sell",
      });
    };
    cross("vwap", s.vwap, "VWAP", rules.vwapCross, "vwapCross");
    cross("vah", s.vah, "VAH", rules.valueAreaCross, "valueAreaCross");
    cross("val", s.val, "VAL", rules.valueAreaCross, "valueAreaCross");

    // ── Volume z-score: once per completed bar ──
    if (s.volumeZ && s.volumeZ.time > this.lastZBar) {
      this.lastZBar = s.volumeZ.time;
      if (rules.volumeZ && s.volumeZ.z >= settings.volumeZThreshold) {
        fire("volumeZ", cooldown, {
          rule: "volumeZ",
          title: `Volume spike +${s.volumeZ.z.toFixed(1)}σ`,
          headline: "Volume spike",
          figure: `+${s.volumeZ.z.toFixed(1)}σ`,
          body: `5s bar vs prior 20 · threshold ${settings.volumeZThreshold}σ`,
          tone: "warn",
        });
      }
    }

    // ── New stacked imbalance in the live candle ──
    if (s.stacked) {
      const seen = this.stackSeen.get(s.stacked.candleOpen) ?? [];
      for (const run of s.stacked.runs) {
        const overlap = seen.find((r) => r.dir === run.dir && r.start <= run.end && run.start <= r.end);
        if (overlap) {
          overlap.start = Math.min(overlap.start, run.start);
          overlap.end = Math.max(overlap.end, run.end);
          continue;
        }
        seen.push({ ...run });
        if (rules.stackedImbalance) {
          fire(`stack:${s.stacked.candleOpen}:${run.dir}:${run.start}`, 0, {
            rule: "stackedImbalance",
            title: `Stacked ${run.dir} imbalance`,
            headline: `${run.dir === "buy" ? "Buy" : "Sell"} stack`,
            body: `${s.format(run.start)} – ${s.format(run.end)} · live candle`,
            tone: run.dir,
          });
        }
      }
      this.stackSeen.set(s.stacked.candleOpen, seen);
      // Keep only recent candles.
      if (this.stackSeen.size > 8) this.stackSeen.delete(this.stackSeen.keys().next().value!);
    }

    // ── Block print ──
    if (rules.blockPrint && warm && s.averagePrint > 0 && s.newTrades.length) {
      let largest: NormalizedTrade | null = null;
      for (const t of s.newTrades) {
        if (t.quantity >= s.averagePrint * settings.blockPrintRatio && (!largest || t.quantity > largest.quantity)) largest = t;
      }
      if (largest) {
        fire("blockPrint", EVENT_COOLDOWN_MS, {
          rule: "blockPrint",
          title: `Block ${largest.side} ${(largest.quantity / s.averagePrint).toFixed(0)}× average`,
          headline: `Block ${largest.side}`,
          figure: `${(largest.quantity / s.averagePrint).toFixed(0)}×`,
          body: `${largest.quantity} @ ${s.format(largest.price)} · $${compact(largest.quoteVolume)}`,
          tone: largest.side,
        });
      }
    }

    // ── CVD divergence: on entering a divergent state ──
    if (s.divergence !== this.lastDivergence) {
      const entered = s.divergence;
      this.lastDivergence = s.divergence;
      if (entered && rules.cvdDivergence) {
        fire("cvdDivergence", cooldown, {
          rule: "cvdDivergence",
          title: `${entered === "bullish" ? "Bullish" : "Bearish"} CVD divergence`,
          headline: `${entered === "bullish" ? "Bullish" : "Bearish"} divergence`,
          body: entered === "bullish" ? "1m: price down, CVD up" : "1m: price up, CVD down",
          tone: entered === "bullish" ? "buy" : "sell",
        });
      }
    }

    // ── Large liquidation ──
    if (rules.liquidation && s.newLiquidations.length) {
      let largest: NormalizedLiquidation | null = null;
      for (const l of s.newLiquidations) {
        if (l.quoteVolume >= settings.liquidationNotional && (!largest || l.quoteVolume > largest.quoteVolume)) largest = l;
      }
      if (largest) {
        fire("liquidation", EVENT_COOLDOWN_MS, {
          rule: "liquidation",
          title: `${largest.side === "long" ? "Long" : "Short"} liquidation $${compact(largest.quoteVolume)}`,
          headline: `${largest.side === "long" ? "Long" : "Short"} liquidated`,
          figure: `$${compact(largest.quoteVolume)}`,
          body: `${largest.quantity} @ ${s.format(largest.price)}`,
          tone: largest.side === "long" ? "sell" : "buy",
        });
      }
    }

    // ── Absorption / iceberg detections ──
    for (const ev of s.newMicro) {
      const rule: AlertRuleId = ev.kind;
      if (!rules[rule]) continue;
      const held = ev.side === "bid" ? "bid" : "offer";
      fire(`${rule}:${ev.side}:${ev.price}`, cooldown, {
        rule,
        title: `${ev.kind === "absorption" ? "Absorption" : "Iceberg"} at the ${held} ${s.format(ev.price)}`,
        headline: `${ev.side === "bid" ? "Bid" : "Offer"} ${ev.kind === "absorption" ? "absorbing" : "refilling"}`,
        figure: s.format(ev.price),
        body: ev.kind === "absorption"
          ? `${compact(ev.volume)} hit the level · ${ev.ratio.toFixed(1)}× avg window`
          : `${ev.ratio.toFixed(1)}× its displayed size traded · $${compact(ev.notional)}`,
        tone: ev.side === "bid" ? "buy" : "sell",
      });
    }

    return out;
  }
}

function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(0);
}

/**
 * Divergence between the 1-minute change in price and in CVD, from 1-second
 * flow bars. Both moves must be meaningful: price by at least `minTicks`
 * ticks and CVD by at least `minCvdShare` of the minute's volume.
 */
export function cvdDivergence(
  bars: FlowBar[],
  tickSize: number,
  windowBars = 60,
  minTicks = 2,
  minCvdShare = 0.1
): "bullish" | "bearish" | null {
  if (bars.length <= windowBars) return null;
  const last = bars[bars.length - 1];
  const first = bars[bars.length - 1 - windowBars];
  const priceMove = last.close - first.close;
  const cvdMove = last.cvd - first.cvd;
  let volume = 0;
  for (let i = bars.length - windowBars; i < bars.length; i++) volume += bars[i].volume;
  if (Math.abs(priceMove) < tickSize * minTicks || volume <= 0 || Math.abs(cvdMove) < volume * minCvdShare) return null;
  if (priceMove < 0 && cvdMove > 0) return "bullish";
  if (priceMove > 0 && cvdMove < 0) return "bearish";
  return null;
}
