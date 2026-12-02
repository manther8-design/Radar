/**
 * Phase 4.1 — Data Confidence Score (0..100).
 *
 * Confidence is capped by its weakest critical input: missing or synthetic
 * data can only lower the score, never be averaged away by good factors.
 */
export type DataMode = "live" | "delayed" | "demo" | "none";
export type SourceCoverage = "consolidated" | "multi-venue" | "single-venue" | "unknown";

export interface DataConfidenceInput {
  mode: DataMode;
  coverage: SourceCoverage;
  /** Age of the latest quote in ms (undefined = no quotes at all). */
  quoteAgeMs?: number;
  /** Age of the latest trade in ms relative to now. */
  tradeAgeMs?: number;
  /** Average side-classification confidence, 0..1. */
  classificationQuality: number;
  /** Share of volume with a buy/sell attribution, 0..1. */
  sideCoverage: number;
  /** Spread as % of mid (undefined = unknown). */
  spreadPct?: number;
  /** Share of expected fields present / events accepted, 0..1. */
  completeness: number;
  /** Exchange → local latency in ms (undefined = unknown). */
  latencyMs?: number;
}

export interface DataConfidenceFactor {
  name: string;
  score: number; // 0..100
  weight: number;
}

export interface DataConfidence {
  score: number;
  label: "HIGH" | "MEDIUM" | "LOW" | "NO LIVE DATA" | "DEMO";
  factors: DataConfidenceFactor[];
  caps: string[];
}

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

function ageScore(ageMs: number | undefined, fresh: number, dead: number): number {
  if (ageMs === undefined || !Number.isFinite(ageMs)) return 0;
  if (ageMs <= fresh) return 100;
  if (ageMs >= dead) return 0;
  return 100 * (1 - (ageMs - fresh) / (dead - fresh));
}

export function computeDataConfidence(input: DataConfidenceInput): DataConfidence {
  const coverageScore = { consolidated: 100, "multi-venue": 75, "single-venue": 50, unknown: 30 }[input.coverage];
  const sourceScore = { live: 100, delayed: 40, demo: 0, none: 0 }[input.mode];
  const factors: DataConfidenceFactor[] = [
    { name: "Source Quality", score: sourceScore, weight: 0.15 },
    { name: "Coverage", score: coverageScore, weight: 0.1 },
    { name: "Quote Freshness", score: ageScore(input.quoteAgeMs, 1_000, 10_000), weight: 0.15 },
    { name: "Trade Timestamp", score: ageScore(input.tradeAgeMs, 5_000, 120_000), weight: 0.1 },
    { name: "Classification Quality", score: clamp(input.classificationQuality * 100), weight: 0.2 },
    { name: "Spread Quality", score: input.spreadPct === undefined ? 30 : clamp(100 - input.spreadPct * 40), weight: 0.1 },
    { name: "Data Completeness", score: clamp(input.completeness * 100), weight: 0.1 },
    { name: "Feed Latency", score: input.latencyMs === undefined ? 40 : ageScore(input.latencyMs, 250, 5_000), weight: 0.1 },
  ];
  const weighted = factors.reduce((s, f) => s + f.score * f.weight, 0);
  const caps: string[] = [];
  let cap = 100;
  const applyCap = (limit: number, reason: string) => {
    if (limit < cap) cap = limit;
    caps.push(reason);
  };
  if (input.mode === "none") applyCap(0, "No data source connected");
  if (input.mode === "demo") applyCap(10, "Demo / synthetic data");
  if (input.mode === "delayed") applyCap(45, "Delayed data");
  if (input.sideCoverage < 0.5) applyCap(55, "Less than half of volume has a side attribution");
  if (input.quoteAgeMs === undefined) applyCap(70, "No quotes — side inferred by tick rule only");
  if (input.completeness < 0.8) applyCap(60, "Incomplete events");
  if (input.coverage === "single-venue") applyCap(85, "Single-venue coverage, not consolidated");
  const score = Math.round(clamp(Math.min(weighted, cap)));
  const label: DataConfidence["label"] =
    input.mode === "none" ? "NO LIVE DATA" : input.mode === "demo" ? "DEMO" : score >= 75 ? "HIGH" : score >= 50 ? "MEDIUM" : "LOW";
  return { score, label, factors, caps };
}

export function dataModeFromSource(source: string | undefined): DataMode {
  if (!source) return "none";
  const s = source.toLowerCase();
  if (s.includes("demo") || s.includes("mock") || s.includes("synthetic")) return "demo";
  if (s.includes("delayed") || s.includes("yahoo")) return "delayed";
  return "live";
}
