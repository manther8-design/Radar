// ============================================================
// WATCH SITUATION — Arabic directional status for grid cards
// Priority: imminent vertical > armed SM > strong lean > weak/chop
// ============================================================

export type SituationTone = "buy" | "sell" | "warn" | "neutral";

export interface WatchSituation {
  /** Short headline e.g. صعود وشيك */
  label: string;
  /** Direction probability shown next to label */
  pct: number;
  tone: SituationTone;
  /** One-line Arabic detail */
  detail: string;
}

export interface WatchSituationInput {
  upProb: number;
  downProb: number;
  chopProb: number;
  trendLean: "up" | "down" | "chop";
  trendConfidence?: number;
  smartReadiness: number;
  smartSide: "buy" | "sell" | "none";
  smartArmed: boolean;
  smartPhase?: string;
  crashRisk: number;
  crashSide: "buy" | "sell" | "none";
  crashArmed?: boolean;
  preReadiness: number;
  preSide: "buy" | "sell" | "none";
  preArmed?: boolean;
  pivotBias: "buy" | "sell" | "wait";
  pivotScore: number;
  visionBias: "bullish" | "bearish" | "range";
  visionScore: number;
}

function dirPct(input: WatchSituationInput, side: "up" | "down"): number {
  return side === "up" ? input.upProb : input.downProb;
}

/**
 * Ranked Arabic situation for a watch cell.
 * Higher urgency wins; otherwise strong/weak lean from odds.
 */
export function classifyWatchSituation(input: WatchSituationInput): WatchSituation {
  const {
    upProb,
    downProb,
    chopProb,
    trendLean,
    smartReadiness,
    smartSide,
    smartArmed,
    smartPhase,
    crashRisk,
    crashSide,
    crashArmed,
    preReadiness,
    preSide,
    preArmed,
    pivotBias,
    pivotScore,
    visionBias,
    visionScore,
  } = input;

  const crashHot = crashArmed || crashRisk >= 62;
  const preHot = preArmed || preReadiness >= 62;
  const edge = upProb - downProb;

  // 1) Vertical imminent (Crash Catch)
  if (crashHot && crashSide === "buy") {
    return {
      label: "صعود وشيك",
      pct: Math.max(crashRisk, upProb),
      tone: "buy",
      detail: `Crash ${crashRisk}% · احتمال صعود ${upProb}%`,
    };
  }
  if (crashHot && crashSide === "sell") {
    return {
      label: "هبوط وشيك",
      pct: Math.max(crashRisk, downProb),
      tone: "sell",
      detail: `Crash ${crashRisk}% · احتمال هبوط ${downProb}%`,
    };
  }

  // 2) Pre-wave spark
  if (preHot && preSide === "buy") {
    return {
      label: "تجهيز صعود",
      pct: Math.max(preReadiness, upProb),
      tone: "buy",
      detail: `Pre ${preReadiness}% · صعود ${upProb}%`,
    };
  }
  if (preHot && preSide === "sell") {
    return {
      label: "تجهيز هبوط",
      pct: Math.max(preReadiness, downProb),
      tone: "sell",
      detail: `Pre ${preReadiness}% · هبوط ${downProb}%`,
    };
  }

  // 3) Smart Money armed / late phase → reversal flavor
  if (smartArmed && smartSide !== "none") {
    const bull = smartSide === "buy";
    const late = smartPhase === "entry" || smartPhase === "mss" || smartPhase === "divergence";
    if (late) {
      return {
        label: bull ? "انعكاس صاعد وشيك" : "انعكاس هابط وشيك",
        pct: Math.max(smartReadiness, dirPct(input, bull ? "up" : "down")),
        tone: bull ? "buy" : "sell",
        detail: `SM ${smartReadiness}% · ${smartPhase ?? "armed"}`,
      };
    }
    return {
      label: bull ? "انعكاس وشيك ↑" : "انعكاس وشيك ↓",
      pct: Math.max(smartReadiness, dirPct(input, bull ? "up" : "down")),
      tone: bull ? "buy" : "sell",
      detail: `Smart Money ${smartReadiness}%`,
    };
  }

  // 4) Engine conflict → imminent reversal warning
  const bullishEngines =
    (crashSide === "buy" ? 1 : 0) +
    (preSide === "buy" ? 1 : 0) +
    (smartSide === "buy" ? 1 : 0) +
    (pivotBias === "buy" ? 1 : 0) +
    (visionBias === "bullish" ? 1 : 0) +
    (trendLean === "up" ? 1 : 0);
  const bearishEngines =
    (crashSide === "sell" ? 1 : 0) +
    (preSide === "sell" ? 1 : 0) +
    (smartSide === "sell" ? 1 : 0) +
    (pivotBias === "sell" ? 1 : 0) +
    (visionBias === "bearish" ? 1 : 0) +
    (trendLean === "down" ? 1 : 0);
  if (bullishEngines >= 2 && bearishEngines >= 2 && chopProb >= 28) {
    return {
      label: "انعكاس وشيك",
      pct: Math.max(chopProb, Math.abs(edge)),
      tone: "warn",
      detail: `تعارض محركات · تذبذب ${chopProb}%`,
    };
  }

  // 5) High chop
  if (chopProb >= 48 || trendLean === "chop") {
    if (Math.abs(edge) >= 10 && Math.abs(edge) < 18) {
      return {
        label: edge > 0 ? "ضعف في الصعود" : "ضعف في الهبوط",
        pct: Math.abs(edge) + 30,
        tone: "warn",
        detail: `تذبذب ${chopProb}% · فرق ${edge > 0 ? "+" : ""}${edge}`,
      };
    }
    return {
      label: chopProb >= 55 ? "تذبذب عالي" : "استقرار عرضي",
      pct: chopProb,
      tone: "neutral",
      detail: `صعود ${upProb}% · هبوط ${downProb}%`,
    };
  }

  // 6) Strong / mild lean from odds
  if (trendLean === "up") {
    if (upProb >= 58 && edge >= 22) {
      return {
        label: "صعود قوي",
        pct: upProb,
        tone: "buy",
        detail: `ثقة اتجاه · PP ${pivotScore}% · Vision ${visionScore}%`,
      };
    }
    if (upProb >= 45 && smartReadiness < 40 && crashRisk < 45) {
      // fading participation
      if (chopProb >= 32 || (pivotScore > 0 && pivotScore < 35)) {
        return {
          label: "ضعف في الاتجاه",
          pct: upProb,
          tone: "warn",
          detail: `ميل صاعد ضعيف · تذبذب ${chopProb}%`,
        };
      }
    }
    return {
      label: "يميل للصعود",
      pct: upProb,
      tone: "buy",
      detail: `احتمال صعود ${upProb}% مقابل هبوط ${downProb}%`,
    };
  }

  if (trendLean === "down") {
    if (downProb >= 58 && edge <= -22) {
      return {
        label: "هبوط قوي",
        pct: downProb,
        tone: "sell",
        detail: `ثقة اتجاه · PP ${pivotScore}% · Vision ${visionScore}%`,
      };
    }
    if (downProb >= 45 && smartReadiness < 40 && crashRisk < 45) {
      if (chopProb >= 32 || (pivotScore > 0 && pivotScore < 35)) {
        return {
          label: "ضعف في الاتجاه",
          pct: downProb,
          tone: "warn",
          detail: `ميل هابط ضعيف · تذبذب ${chopProb}%`,
        };
      }
    }
    return {
      label: "يميل للهبوط",
      pct: downProb,
      tone: "sell",
      detail: `احتمال هبوط ${downProb}% مقابل صعود ${upProb}%`,
    };
  }

  return {
    label: "محايد",
    pct: Math.max(chopProb, 33),
    tone: "neutral",
    detail: "لا ميل واضح بعد",
  };
}

/** Compact engine chips for a 20-cell monitor. */
export function watchStateChips(input: {
  smartReadiness: number;
  smartSide: "buy" | "sell" | "none";
  smartArmed: boolean;
  crashRisk: number;
  crashSide: "buy" | "sell" | "none";
  preReadiness: number;
  preSide: "buy" | "sell" | "none";
  pivotScore: number;
  pivotBias: "buy" | "sell" | "wait";
  visionScore: number;
  visionBias: "bullish" | "bearish" | "range";
  upProb: number;
  downProb: number;
  chopProb: number;
}): Array<{ key: string; text: string; tone: SituationTone }> {
  const sideTone = (s: "buy" | "sell" | "none" | "wait" | "bullish" | "bearish" | "range"): SituationTone => {
    if (s === "buy" || s === "bullish") return "buy";
    if (s === "sell" || s === "bearish") return "sell";
    return "neutral";
  };
  return [
    {
      key: "sm",
      text: `SM ${input.smartReadiness}%${input.smartArmed ? "⚡" : ""}`,
      tone: input.smartReadiness >= 40 ? sideTone(input.smartSide) : "neutral",
    },
    {
      key: "cr",
      text: `CR ${input.crashRisk}%`,
      tone: input.crashRisk >= 40 ? sideTone(input.crashSide) : "neutral",
    },
    {
      key: "pre",
      text: `PR ${input.preReadiness}%`,
      tone: input.preReadiness >= 40 ? sideTone(input.preSide) : "neutral",
    },
    {
      key: "pp",
      text: `PP ${input.pivotScore}%`,
      tone: input.pivotScore >= 35 ? sideTone(input.pivotBias) : "neutral",
    },
    {
      key: "vi",
      text: `VI ${input.visionScore}%`,
      tone: input.visionScore >= 40 ? sideTone(input.visionBias) : "neutral",
    },
    {
      key: "odds",
      text: `↑${input.upProb} ↓${input.downProb} ∿${input.chopProb}`,
      tone:
        input.upProb - input.downProb >= 16
          ? "buy"
          : input.downProb - input.upProb >= 16
            ? "sell"
            : "warn",
    },
  ];
}
