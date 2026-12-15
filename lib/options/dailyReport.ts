/**
 * Daily report: what the scanner flagged on a New York trading date and what
 * happened afterwards (from Contract Memory outcome tracking). Descriptive
 * only; hit rates follow the same minimum-sample rule as the pattern engine.
 */
import type { MemoryRecord } from "./contractMemory";
import { contractLabel } from "./occ";
import { MIN_SAMPLE_FOR_RATES } from "./historical";

export interface ReportRow {
  contractId: string;
  label: string;
  discoveredAt: number;
  entry: number;
  peak: number;
  last: number;
  mfePct: number;
  maePct: number;
  returnPct: number;
  timeToPeakMin: number;
  early: number;
  whale: number;
  quality: number;
  trap: number;
  dte: number;
  tradeLevel: boolean;
  tracking: boolean;
}

export interface DailyReport {
  /** v4.24: today's GO paper trades, counted per independent bet (filled by the store). */
  paper?: { trades: number; bets: number; betWins: number; dollars: number };
  date: string;
  test: boolean;
  totalSignals: number;
  reached50: number;
  reached100: number;
  reached200: number;
  collapsed: number;
  avgMfePct: number | null;
  avgMaePct: number | null;
  medianReturnPct: number | null;
  medianTimeToPeakMin: number | null;
  hitRate100Pct: number | null;
  byEarly: Array<{ bucket: string; count: number; avgMfePct: number | null; reached100: number }>;
  top: ReportRow[];
  worst: ReportRow[];
  rows: ReportRow[];
  note: string;
}

const NY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
export const nyTradingDate = (ms: number) => NY.format(new Date(ms));

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function buildDailyReport(records: MemoryRecord[], date: string, test: boolean): DailyReport {
  const rows: ReportRow[] = records
    .filter((r) => nyTradingDate(r.firstDiscoveryAt) === date && r.initial.premium > 0)
    .map((r) => {
      const p = r.performance;
      const [underlying] = [r.underlying];
      return {
        contractId: r.contractId,
        label: contractLabel({ id: r.contractId, underlying, right: r.right, strike: r.strike, expiration: r.expiration, multiplier: 100 }),
        discoveredAt: r.firstDiscoveryAt, entry: r.initial.premium, peak: p.peakPremium, last: p.lastPrice,
        mfePct: p.mfePct, maePct: p.maePct, returnPct: (p.lastPrice / r.initial.premium - 1) * 100,
        timeToPeakMin: p.timeToPeakMs / 60_000, early: r.initial.early, whale: r.initial.whale, quality: r.initial.quality,
        trap: r.initial.trap, dte: r.initial.dte, tradeLevel: r.initial.tradeLevel, tracking: !p.completed,
      };
    })
    .sort((a, b) => a.discoveredAt - b.discoveredAt);
  const n = rows.length;
  const buckets = [
    { bucket: "Early ≥ 70", test: (r: ReportRow) => r.early >= 70 },
    { bucket: "Early 50–69", test: (r: ReportRow) => r.early >= 50 && r.early < 70 },
    { bucket: "Early < 50", test: (r: ReportRow) => r.early < 50 },
  ];
  const reached100 = rows.filter((r) => r.mfePct >= 100).length;
  return {
    date, test, totalSignals: n,
    reached50: rows.filter((r) => r.mfePct >= 50).length,
    reached100,
    reached200: rows.filter((r) => r.mfePct >= 200).length,
    collapsed: rows.filter((r) => r.maePct <= -50 && r.mfePct < 20).length,
    avgMfePct: mean(rows.map((r) => r.mfePct)),
    avgMaePct: mean(rows.map((r) => r.maePct)),
    medianReturnPct: median(rows.map((r) => r.returnPct)),
    medianTimeToPeakMin: median(rows.filter((r) => r.mfePct > 0).map((r) => r.timeToPeakMin)),
    hitRate100Pct: n >= MIN_SAMPLE_FOR_RATES ? (reached100 / n) * 100 : null,
    byEarly: buckets.map((b) => {
      const xs = rows.filter(b.test);
      return { bucket: b.bucket, count: xs.length, avgMfePct: mean(xs.map((x) => x.mfePct)), reached100: xs.filter((x) => x.mfePct >= 100).length };
    }).filter((b) => b.count > 0),
    top: [...rows].sort((a, b) => b.mfePct - a.mfePct).slice(0, 10),
    worst: [...rows].sort((a, b) => a.maePct - b.maePct).slice(0, 5),
    rows,
    note: [
      test ? "TEST mode (free/indicative feed): delayed data — do not judge signal timing from this report." : null,
      n < MIN_SAMPLE_FOR_RATES ? `Sample ${n} < ${MIN_SAMPLE_FOR_RATES}: hit rate withheld.` : null,
      "MFE = best price after the signal (hindsight), not an achievable exit.",
    ].filter(Boolean).join(" "),
  };
}

export function reportToCsv(r: DailyReport): string {
  const head = ["contract", "discovered_utc", "entry", "peak", "last", "mfe_pct", "mae_pct", "return_pct", "time_to_peak_min", "early", "whale", "quality", "trap", "dte", "trade_level", "test"];
  const lines = r.rows.map((x) => [x.label, new Date(x.discoveredAt).toISOString(), x.entry, x.peak, x.last, x.mfePct.toFixed(1), x.maePct.toFixed(1), x.returnPct.toFixed(1), x.timeToPeakMin.toFixed(1), x.early, x.whale, x.quality, x.trap, x.dte.toFixed(1), x.tradeLevel, r.test].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
  return [head.join(","), ...lines].join("\n");
}

/**
 * v4.23: group the day's signals into independent bets — same underlying + direction.
 * "SPY 2026-12-16 687 P" and "SPY 2026-12-17 683 P" are the same bet ("SPY falls"),
 * so a single market move is counted once, not thirty times.
 */
export interface BetGroup { key: string; underlying: string; right: "C" | "P" | "?"; rows: ReportRow[]; first: ReportRow; bestMfePct: number; medianMfePct: number; reached100: number }

export function betOfLabel(label: string): { underlying: string; right: "C" | "P" | "?" } {
  const parts = label.trim().split(/\s+/);
  const last = (parts[parts.length - 1] ?? "").toUpperCase();
  return { underlying: (parts[0] ?? "?").toUpperCase(), right: last.startsWith("C") ? "C" : last.startsWith("P") ? "P" : "?" };
}

export function groupBets(rows: ReportRow[]): BetGroup[] {
  const m = new Map<string, ReportRow[]>();
  for (const r of rows) { const b = betOfLabel(r.label); const k = `${b.underlying}|${b.right}`; m.set(k, [...(m.get(k) ?? []), r]); }
  return [...m.entries()].map(([key, rs]) => {
    const [underlying, right] = key.split("|") as [string, "C" | "P" | "?"];
    const mfes = rs.map((r) => r.mfePct).sort((a, b) => a - b);
    const mid = Math.floor(mfes.length / 2);
    const median = mfes.length % 2 ? mfes[mid] : (mfes[mid - 1] + mfes[mid]) / 2;
    const first = [...rs].sort((a, b) => a.discoveredAt - b.discoveredAt)[0];
    return { key, underlying, right, rows: [...rs].sort((a, b) => b.mfePct - a.mfePct), first, bestMfePct: mfes[mfes.length - 1], medianMfePct: median, reached100: rs.filter((r) => r.mfePct >= 100).length };
  }).sort((a, b) => b.medianMfePct - a.medianMfePct);
}
