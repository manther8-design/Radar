/**
 * Watch Summary — one compact row per watched stock, combining every engine:
 * multi-timeframe bias, Radar 4.0 (score, timing, plan), the watch-card
 * probability model, live equity order flow and options activity.
 *
 * "Lean" is a weighted vote of independent sources, reported with how many
 * sources agree. It is an internal ranking, not a probability of profit.
 */
import type { WatchCardState } from "@/lib/engine/watchSnapshot";
import type { MtfConfluenceReport, MtfKey } from "@/lib/engine/v4/mtfConfluence";
import type { UnderlyingFlowSummary } from "@/lib/marketdata/underlyingFlowBook";
import type { UnderlyingHeat } from "@/lib/options/heat";
import type { NewsCatalystReport } from "@/lib/engine/v4/newsCatalyst";

export const SUMMARY_FRAMES: MtfKey[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"];

export type FrameArrow = "up" | "down" | "flat" | "none";
export type LeanSide = "up" | "down" | "neutral";

export interface LeanVote { source: string; weight: number; value: number /* −1..1 */ }

export interface SummaryRow {
  symbol: string;
  price: number | null;
  changePct: number | null;
  frames: Record<MtfKey, { arrow: FrameArrow; strength: number | null }>;
  mtfAligned: number | null;
  lean: { side: LeanSide; strength: number; agree: number; voters: number; votes: LeanVote[] };
  /** Price that would confirm the current state, and price that would cancel it. */
  trigger: { activate: number | null; invalidate: number | null; activateDistPct: number | null; invalidateDistPct: number | null; basis: string };
  radar: { score: number | null; timing: string | null; timingAr: string | null; state: string | null; grade: string | null; early: boolean };
  target1: number | null;
  rvol: number | null;
  flow: { imbalance5m: number; volumeMultiple: number; accumulation: string } | null;
  options: { skew: number; unusual: number; hunt: number } | null;
  news: { recent: boolean; tone: string; ageHours: number | null } | null;
  earningsInDays: number | null;
  dataConfidence: number | null;
  situation: string;
  status: WatchCardState["status"];
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));

export interface SummaryInputs {
  card: WatchCardState;
  mtf?: MtfConfluenceReport | null;
  flow?: UnderlyingFlowSummary | null;
  heat?: UnderlyingHeat | null;
  news?: NewsCatalystReport | null;
  earningsAt?: number | null;
  now?: number;
}

export function buildSummaryRow(x: SummaryInputs): SummaryRow {
  const { card } = x;
  const now = x.now ?? Date.now();
  const r = card.radar40 ?? null;
  const frames = {} as SummaryRow["frames"];
  for (const k of SUMMARY_FRAMES) {
    const f = x.mtf?.frames.find((fr) => fr.tf === k);
    frames[k] = !f || f.barsUsed === 0
      ? { arrow: "none", strength: null }
      : { arrow: f.bias === "BULLISH" ? "up" : f.bias === "BEARISH" ? "down" : "flat", strength: f.strength };
  }

  // ── Lean: weighted vote of independent sources ──
  const votes: LeanVote[] = [];
  if (x.mtf && x.mtf.totalFrames > 0) {
    const v = (x.mtf.bullishCount - x.mtf.bearishCount) / x.mtf.totalFrames;
    votes.push({ source: "الفريمات", weight: 0.3, value: clamp1(v) });
  }
  if (r && !r.excluded && r.direction !== "WAIT") {
    votes.push({ source: "رادار 4.0", weight: 0.25, value: (r.direction === "CALL" ? 1 : -1) * (r.score / 100) });
  }
  if (card.status === "ready" && card.upProb + card.downProb > 0) {
    votes.push({ source: "نموذج الاحتمالات", weight: 0.2, value: clamp1((card.upProb - card.downProb) / 100) });
  }
  const flowLive = x.flow && x.flow.dataMode === "live" && x.flow.trades60 > 0 && now - x.flow.timestamp < 180_000 ? x.flow : null;
  if (flowLive) votes.push({ source: "تدفق الصفقات", weight: 0.15, value: clamp1(flowLive.imbalance300 / 0.4) });
  if (x.heat && x.heat.callVolume15m + x.heat.putVolume15m > 0) {
    votes.push({ source: "الخيارات", weight: 0.1, value: clamp1(x.heat.skew) });
  }
  const wSum = votes.reduce((s, v) => s + v.weight, 0);
  const score = wSum > 0 ? votes.reduce((s, v) => s + v.weight * v.value, 0) / wSum : 0;
  const side: LeanSide = Math.abs(score) < 0.12 || votes.length < 2 ? "neutral" : score > 0 ? "up" : "down";
  const agree = side === "neutral" ? 0 : votes.filter((v) => Math.sign(v.value) === (side === "up" ? 1 : -1) && Math.abs(v.value) >= 0.1).length;
  // Strength 50..95: never presented as certainty; shrinks when few sources vote.
  const coverage = Math.min(1, wSum / 0.75);
  const strength = side === "neutral" ? 50 : Math.round(Math.min(95, 50 + 45 * Math.abs(score) * coverage));

  // ── Activation / invalidation of the current state ──
  const price = card.price;
  const plan = r?.plan ?? null;
  let activate: number | null = null, invalidate: number | null = null, basis = "—";
  if (plan && price) {
    if (side === "down" || r?.direction === "PUT") {
      activate = plan.support > 0 && plan.support < price ? plan.support : null;
      invalidate = plan.resistance > price ? plan.resistance : plan.stopLoss;
      basis = "كسر الدعم يؤكد الهبوط · العودة فوق المقاومة تلغيه";
    } else if (side === "up" || r?.direction === "CALL") {
      activate = plan.resistance > price ? plan.resistance : plan.entryZone ? plan.entryZone[1] : null;
      invalidate = plan.stopLoss ?? (plan.support > 0 ? plan.support : null);
      basis = "اختراق المقاومة يؤكد الصعود · كسر الوقف/الدعم يلغيه";
    } else {
      activate = plan.resistance > price ? plan.resistance : null;
      invalidate = plan.support > 0 && plan.support < price ? plan.support : null;
      basis = "نطاق: اختراق الأعلى للصعود · كسر الأسفل للهبوط";
    }
  }
  const dist = (lvl: number | null) => (lvl && price ? ((lvl - price) / price) * 100 : null);

  const latestNews = x.news?.items?.length ? [...x.news.items].sort((a, b) => a.ageHours - b.ageHours)[0] : null;
  const earningsInDays = x.earningsAt ? (x.earningsAt - now) / 86_400_000 : null;
  return {
    symbol: card.symbol,
    price,
    changePct: card.changePct,
    frames,
    mtfAligned: x.mtf?.alignmentScore ?? null,
    lean: { side, strength, agree, voters: votes.length, votes },
    trigger: { activate, invalidate, activateDistPct: dist(activate), invalidateDistPct: dist(invalidate), basis },
    radar: {
      score: r ? r.score : null, timing: r?.timing ?? null, timingAr: r?.timingAr ?? null, state: r?.alertStateAr ?? null,
      grade: r?.grade ?? null, early: !!r?.accumulation.isEarlyAccumulation,
    },
    target1: plan?.targets?.[0] ?? null,
    rvol: r?.rvol ?? null,
    flow: flowLive ? { imbalance5m: flowLive.imbalance300, volumeMultiple: flowLive.volumeMultiple, accumulation: flowLive.accumulation } : null,
    options: x.heat ? { skew: x.heat.skew, unusual: x.heat.unusualContracts, hunt: x.heat.huntScore } : null,
    news: x.news ? { recent: x.news.recentCatalystFound, tone: x.news.dominantTone, ageHours: latestNews?.ageHours ?? null } : null,
    earningsInDays: earningsInDays !== null && earningsInDays >= -0.5 ? earningsInDays : null,
    dataConfidence: r?.dataConfidence?.score ?? null,
    situation: card.situation,
    status: card.status,
  };
}

export type SummarySortKey = "watch" | "lean" | "radar" | "change" | "rvol" | "mtf" | "options" | "activate";

export function sortSummary(rows: SummaryRow[], key: SummarySortKey): SummaryRow[] {
  if (key === "watch") return rows;
  const v = (r: SummaryRow): number => {
    switch (key) {
      case "lean": return r.lean.side === "neutral" ? 0 : r.lean.strength * (r.lean.side === "up" ? 1 : 1);
      case "radar": return r.radar.score ?? -1;
      case "change": return r.changePct ?? -999;
      case "rvol": return r.rvol ?? -1;
      case "mtf": return r.mtfAligned ?? -1;
      case "options": return r.options?.hunt ?? -1;
      case "activate": return r.trigger.activateDistPct === null ? -999 : -Math.abs(r.trigger.activateDistPct);
    }
  };
  return [...rows].sort((a, b) => v(b) - v(a));
}
