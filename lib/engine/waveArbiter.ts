// ============================================================
// WAVE ARBITER — resolve conflicting buy/sell engines into one call
// Priority: Crash Catch armed > Pre-Wave armed > Wave Vision fresh
//           > Violent impulse scalp > Swing > Scalp
// ============================================================

import type { TradeBias, TradeSignalState } from "@/lib/engine/alerts";
import type { CrashCatchState } from "@/lib/engine/crashCatch";
import type { PreWaveState } from "@/lib/engine/preWave";
import type { WaveVisionState } from "@/lib/engine/waveVision";
import type { ForceFlowState } from "@/lib/engine/forceFlow";
import type { SmartMoneyState } from "@/lib/engine/smartMoney";

export type ArbiterSource =
  | "crashCatch"
  | "forceFlow"
  | "smartMoney"
  | "preWave"
  | "waveVision"
  | "impulse"
  | "swing"
  | "scalp"
  | "none";

export interface ArbiterDecision {
  bias: TradeBias;
  confidence: number;
  source: ArbiterSource;
  title: string;
  detail: string;
  /** When scalp/swing disagree with the winner. */
  conflict: boolean;
  suppressed: string[];
}

function sideOf(v: "buy" | "sell" | "none" | TradeBias): TradeBias {
  if (v === "buy" || v === "sell") return v;
  return "wait";
}

export function arbitrateWaveCall(input: {
  crash: CrashCatchState;
  preWave: PreWaveState;
  vision: WaveVisionState;
  scalp: TradeSignalState;
  swing: TradeSignalState;
  force?: ForceFlowState | null;
  smartMoney?: SmartMoneyState | null;
  /** True when short-window velocity + delta agree (vertical impulse). */
  impulse?: { side: TradeBias; score: number; reason: string } | null;
}): ArbiterDecision {
  const suppressed: string[] = [];
  const crashSide = sideOf(input.crash.side);
  const preSide = sideOf(input.preWave.side);
  const forceSide = sideOf(input.force?.side ?? "none");
  const smartSide = sideOf(input.smartMoney?.side ?? "none");
  const visionSide = input.vision.fresh
    ? input.vision.fresh.side
    : input.vision.bias === "bullish"
      ? "buy"
      : input.vision.bias === "bearish"
        ? "sell"
        : "wait";

  // 1) Armed Crash Catch wins — vertical cliff is urgent
  if (input.crash.armed && crashSide !== "wait") {
    const conflict =
      (input.swing.bias !== "wait" && input.swing.bias !== crashSide) ||
      (input.scalp.bias !== "wait" && input.scalp.bias !== crashSide);
    if (conflict) {
      if (input.swing.bias !== "wait" && input.swing.bias !== crashSide) {
        suppressed.push(`swing ${input.swing.bias}`);
      }
      if (input.scalp.bias !== "wait" && input.scalp.bias !== crashSide) {
        suppressed.push(`scalp ${input.scalp.bias}`);
      }
    }
    return {
      bias: crashSide,
      confidence: input.crash.risk,
      source: "crashCatch",
      title: input.crash.label,
      detail: input.crash.summary,
      conflict,
      suppressed,
    };
  }

  // 1b) Armed Force Flow (liq cascade / OI) — perp-native vertical confirm
  if (input.force?.armed && forceSide !== "wait") {
    const conflict =
      (input.swing.bias !== "wait" && input.swing.bias !== forceSide) ||
      (input.scalp.bias !== "wait" && input.scalp.bias !== forceSide);
    if (conflict) {
      if (input.swing.bias !== "wait" && input.swing.bias !== forceSide) suppressed.push(`swing ${input.swing.bias}`);
      if (input.scalp.bias !== "wait" && input.scalp.bias !== forceSide) suppressed.push(`scalp ${input.scalp.bias}`);
    }
    return {
      bias: forceSide,
      confidence: input.force.score,
      source: "forceFlow",
      title: input.force.label,
      detail: input.force.summary,
      conflict,
      suppressed,
    };
  }

  // 1c) Armed Smart Money playbook (trend → sweep → div → MSS)
  if (input.smartMoney?.armed && smartSide !== "wait") {
    const conflict =
      (input.swing.bias !== "wait" && input.swing.bias !== smartSide) ||
      (input.scalp.bias !== "wait" && input.scalp.bias !== smartSide);
    if (conflict) {
      if (input.swing.bias !== "wait" && input.swing.bias !== smartSide) suppressed.push(`swing ${input.swing.bias}`);
      if (input.scalp.bias !== "wait" && input.scalp.bias !== smartSide) suppressed.push(`scalp ${input.scalp.bias}`);
    }
    return {
      bias: smartSide,
      confidence: input.smartMoney.readiness,
      source: "smartMoney",
      title: input.smartMoney.label,
      detail: input.smartMoney.summary,
      conflict,
      suppressed,
    };
  }

  // 2) Armed Pre-Wave
  if (input.preWave.armed && preSide !== "wait") {
    const conflict =
      (input.crash.side !== "none" && input.crash.side !== preSide && input.crash.risk >= 45) ||
      (input.swing.bias !== "wait" && input.swing.bias !== preSide);
    if (conflict && input.swing.bias !== "wait" && input.swing.bias !== preSide) {
      suppressed.push(`swing ${input.swing.bias}`);
    }
    return {
      bias: preSide,
      confidence: input.preWave.readiness,
      source: "preWave",
      title: input.preWave.label,
      detail: input.preWave.summary,
      conflict,
      suppressed,
    };
  }

  // 3) Fresh Wave Vision mark
  if (input.vision.fresh && input.vision.fresh.confluence >= 62) {
    const side = input.vision.fresh.side;
    return {
      bias: side,
      confidence: Math.round(input.vision.fresh.confluence * 0.6 + input.vision.fresh.aggression * 0.4),
      source: "waveVision",
      title: `${side === "buy" ? "شراء" : "بيع"} · ${input.vision.fresh.tag}`,
      detail: input.vision.fresh.reason,
      conflict: input.swing.bias !== "wait" && input.swing.bias !== side,
      suppressed:
        input.swing.bias !== "wait" && input.swing.bias !== side ? [`swing ${input.swing.bias}`] : [],
    };
  }

  // 4) Violent impulse (velocity path) — early vertical without VWAP lag
  if (input.impulse && input.impulse.side !== "wait" && input.impulse.score >= 2) {
    return {
      bias: input.impulse.side,
      confidence: Math.min(95, 50 + input.impulse.score * 12),
      source: "impulse",
      title: `Impulse ${input.impulse.side === "buy" ? "UP" : "DOWN"}`,
      detail: input.impulse.reason,
      conflict: input.swing.bias !== "wait" && input.swing.bias !== input.impulse.side,
      suppressed:
        input.swing.bias !== "wait" && input.swing.bias !== input.impulse.side
          ? [`swing ${input.swing.bias}`]
          : [],
    };
  }

  // 5) Swing vs scalp — prefer agreement; on conflict use higher score or wait
  if (input.swing.bias !== "wait" && input.scalp.bias !== "wait") {
    if (input.swing.bias === input.scalp.bias) {
      return {
        bias: input.swing.bias,
        confidence: Math.min(95, 40 + input.swing.score * 8 + input.scalp.score * 4),
        source: "swing",
        title: `SWING ${input.swing.bias.toUpperCase()}`,
        detail: [...input.swing.reasons.slice(0, 2), ...input.scalp.reasons.slice(0, 1)].join(" · "),
        conflict: false,
        suppressed: [],
      };
    }
    // Conflict: require clear score gap; else WAIT
    if (input.swing.score >= input.scalp.score + 2) {
      suppressed.push(`scalp ${input.scalp.bias}`);
      return {
        bias: input.swing.bias,
        confidence: 40 + input.swing.score * 8,
        source: "swing",
        title: `SWING ${input.swing.bias.toUpperCase()}`,
        detail: `تعارض مع Scalp — رُجّح السوينغ · ${input.swing.reasons.slice(0, 2).join(" · ")}`,
        conflict: true,
        suppressed,
      };
    }
    if (input.scalp.score >= input.swing.score + 2) {
      suppressed.push(`swing ${input.swing.bias}`);
      return {
        bias: input.scalp.bias,
        confidence: 40 + input.scalp.score * 10,
        source: "scalp",
        title: `SCALP ${input.scalp.bias.toUpperCase()}`,
        detail: `تعارض مع Swing — رُجّح السكالب · ${input.scalp.reasons.slice(0, 2).join(" · ")}`,
        conflict: true,
        suppressed,
      };
    }
    return {
      bias: "wait",
      confidence: 20,
      source: "none",
      title: "تعارض آفاق",
      detail: `Scalp ${input.scalp.bias} × Swing ${input.swing.bias} — انتظر اتفاق`,
      conflict: true,
      suppressed: [`scalp ${input.scalp.bias}`, `swing ${input.swing.bias}`],
    };
  }

  if (input.swing.bias !== "wait") {
    return {
      bias: input.swing.bias,
      confidence: 35 + input.swing.score * 10,
      source: "swing",
      title: `SWING ${input.swing.bias.toUpperCase()}`,
      detail: input.swing.reasons.slice(0, 3).join(" · "),
      conflict: false,
      suppressed: [],
    };
  }

  if (input.scalp.bias !== "wait") {
    return {
      bias: input.scalp.bias,
      confidence: 30 + input.scalp.score * 12,
      source: "scalp",
      title: `SCALP ${input.scalp.bias.toUpperCase()}`,
      detail: input.scalp.reasons.slice(0, 3).join(" · "),
      conflict: false,
      suppressed: [],
    };
  }

  // Soft lean from crash/pre without arm
  if (visionSide !== "wait" && input.vision.biasScore >= 55) {
    return {
      bias: visionSide,
      confidence: input.vision.biasScore,
      source: "waveVision",
      title: `انحياز ${visionSide === "buy" ? "صاعد" : "هابط"}`,
      detail: input.vision.summary,
      conflict: false,
      suppressed: [],
    };
  }

  return {
    bias: "wait",
    confidence: 0,
    source: "none",
    title: "انتظار",
    detail: "لا اتفاق بين المحركات",
    conflict: false,
    suppressed: [],
  };
}
