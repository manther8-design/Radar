// ============================================================
// QUALITY GATE — HTF confirm + vol/session + outcome weights
// Downgrades discretionary calls to WAIT; urgent crash/force can pass.
// ============================================================

import type { FootprintCandle, MarketType } from "@/lib/types/market";
import type { TradeBias } from "@/lib/engine/alerts";
import type { ArbiterDecision, ArbiterSource } from "@/lib/engine/waveArbiter";
import { calcHtfBias, htfAllows, type HtfBiasState, type HtfLean } from "@/lib/engine/htfBias";
import {
  calcVolSessionFilter,
  type VolSessionState,
} from "@/lib/engine/volSessionFilter";
import {
  engineStatsFromHistory,
  isSourceSuppressed,
  type EngineStats,
} from "@/lib/engine/signalOutcomes";

export interface QualityGateState {
  htf: HtfBiasState;
  vol: VolSessionState;
  engineStats: EngineStats[];
  /** True when a non-urgent signal should be forced to WAIT. */
  blockDiscretionary: boolean;
  reasons: string[];
  summary: string;
}

export const IDLE_QUALITY_GATE: QualityGateState = {
  htf: {
    tf15: "wait",
    tf1h: "wait",
    tf1d: "wait",
    confirm: "wait",
    aligned: false,
    summary: "HTF بانتظار شموع",
  },
  vol: {
    atrPct: 0,
    atrMedianPct: 0,
    elevated: false,
    sessionRisk: false,
    block: false,
    reason: "تقلب/جلسة ضمن النطاق",
  },
  engineStats: [],
  blockDiscretionary: false,
  reasons: [],
  summary: "بوابة الجودة جاهزة",
};

const URGENT: ReadonlySet<ArbiterSource> = new Set(["crashCatch", "forceFlow"]);

export function calcQualityGate(input: {
  candles: FootprintCandle[];
  now?: number;
  marketType?: MarketType | string;
  engineStats?: EngineStats[];
}): QualityGateState {
  const htf = calcHtfBias(input.candles);
  const vol = calcVolSessionFilter({
    candles: input.candles,
    now: input.now,
    marketType: input.marketType,
  });
  const engineStats = input.engineStats ?? engineStatsFromHistory();
  const reasons: string[] = [];
  if (vol.block) reasons.push(vol.reason);
  if (htf.confirm === "wait") reasons.push(htf.summary);

  const blockDiscretionary = vol.block || htf.confirm === "wait";
  const summary = blockDiscretionary
    ? reasons[0] ?? "WAIT: جودة الإشارة ضعيفة"
    : `جودة جيدة · ${htf.summary}`;

  return { htf, vol, engineStats, blockDiscretionary, reasons, summary };
}

/** Map arbiter bias to HTF lean. */
function biasToLean(bias: TradeBias): HtfLean {
  if (bias === "buy" || bias === "sell") return bias;
  return "wait";
}

/**
 * Apply quality gate on top of an arbiter decision.
 * Urgent crash/force bypass vol/session; still soft-check HTF when aligned opposite.
 */
export function applyQualityGate(
  decision: ArbiterDecision,
  gate: QualityGateState,
): ArbiterDecision {
  if (decision.bias === "wait") return decision;

  const urgent = URGENT.has(decision.source);
  const suppressed = isSourceSuppressed(decision.source, gate.engineStats);
  if (suppressed && !urgent) {
    return {
      bias: "wait",
      confidence: Math.min(decision.confidence, 25),
      source: "none",
      title: "محرك مُخمَد",
      detail: `${decision.source} أداء ضعيف تاريخياً — WAIT`,
      conflict: decision.conflict,
      suppressed: [...decision.suppressed, decision.source],
    };
  }

  if (gate.vol.block && !urgent) {
    return {
      bias: "wait",
      confidence: Math.min(decision.confidence, 28),
      source: "none",
      title: "WAIT تقلب/جلسة",
      detail: gate.vol.reason,
      conflict: decision.conflict,
      suppressed: [...decision.suppressed, decision.source],
    };
  }

  const lean = biasToLean(decision.bias);
  const strict = !urgent;
  if (!htfAllows(lean, gate.htf, strict)) {
    // Urgent opposite HTF: keep but cut confidence hard
    if (urgent) {
      return {
        ...decision,
        confidence: Math.round(decision.confidence * 0.55),
        detail: `${decision.detail} · تحذير: ${gate.htf.summary}`,
        conflict: true,
        suppressed: [...decision.suppressed, `htf ${gate.htf.confirm}`],
      };
    }
    return {
      bias: "wait",
      confidence: Math.min(decision.confidence, 30),
      source: "none",
      title: "WAIT HTF",
      detail: gate.htf.summary,
      conflict: true,
      suppressed: [...decision.suppressed, decision.source],
    };
  }

  // HTF aligned → bump confidence slightly
  if (gate.htf.aligned && gate.htf.confirm === lean) {
    return {
      ...decision,
      confidence: Math.min(98, decision.confidence + 6),
      detail: `${decision.detail} · ${gate.htf.summary}`,
    };
  }

  return decision;
}

/** Weight map for trendOdds vote scaling. */
export function engineWeightMap(stats: EngineStats[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const s of stats) map[s.source] = s.weight;
  return map;
}
