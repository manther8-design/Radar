/**
 * Underlying Heat — which stocks are "heating up" in the options market right
 * now. Aggregates the tracked contracts per underlying (calls vs puts volume
 * and its growth, unusual / awakening contracts, best Early score) and checks
 * alignment with the live equity order flow. Describes activity; it does not
 * infer opening/closing positions.
 */
import type { HunterRow } from "./hunterEngine";
import type { UnderlyingFlowSummary } from "@/lib/marketdata/underlyingFlowBook";
import { contractLabel } from "./occ";

export type HeatDirection = "bullish" | "bearish" | "mixed";

export interface UnderlyingHeat {
  underlying: string;
  huntScore: number;
  direction: HeatDirection;
  callVolume15m: number;
  putVolume15m: number;
  callPremium15m: number;
  putPremium15m: number;
  /** (calls − puts) / (calls + puts) over 15m, −1..1 */
  skew: number;
  /** total 15m volume vs previous 15m */
  growth: number;
  unusualContracts: number;
  awakeningContracts: number;
  whaleContracts: number;
  trackedContracts: number;
  best: { id: string; label: string; early: number; whale: number; premium: number | null } | null;
  equity: { imbalance300: number; volumeMultiple: number; aligned: boolean } | null;
  /** Context from Radar 4.0 engines, when available. */
  context: { earningsInDays: number | null; newsRecent: boolean | null; newsTone: string | null; newsAgeHours: number | null; mtfBias: string | null; mtfAlignment: number | null } ;
  reasons: string[];
}

const c01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

export function underlyingHeat(rows: HunterRow[], flows: Record<string, UnderlyingFlowSummary | null> = {}): UnderlyingHeat[] {
  const groups = new Map<string, HunterRow[]>();
  for (const r of rows) {
    const u = r.contract.underlying;
    if (!groups.has(u)) groups.set(u, []);
    groups.get(u)!.push(r);
  }
  const out: UnderlyingHeat[] = [];
  for (const [u, xs] of groups) {
    let cv = 0, pv = 0, cp = 0, pp = 0, prev = 0;
    for (const r of xs) {
      const w = r.metrics.windows[900];
      if (r.contract.right === "call") { cv += w.volume; cp += w.premium; } else { pv += w.volume; pp += w.premium; }
      prev += w.prevVolume;
    }
    const total = cv + pv;
    const skew = total > 0 ? (cv - pv) / total : 0;
    const growth = prev > 0 ? total / prev : total > 0 ? 3 : 0;
    const unusual = xs.filter((r) => r.metrics.isUnusual).length;
    const awakening = xs.filter((r) => r.phase === "AWAKENING" || r.phaseTransition?.to === "AWAKENING").length;
    const whales = xs.filter((r) => r.whale.score >= 50).length;
    const direction: HeatDirection = total === 0 ? "mixed" : skew >= 0.2 ? "bullish" : skew <= -0.2 ? "bearish" : "mixed";
    const bestRow = [...xs].sort((a, b) => b.early.score - a.early.score || b.whale.score - a.whale.score)[0];
    const f = flows[u];
    const liveFlow = f && f.dataMode === "live" && f.trades60 > 0 ? f : null;
    const dirSign = direction === "bullish" ? 1 : direction === "bearish" ? -1 : 0;
    const aligned = !!liveFlow && dirSign !== 0 && Math.sign(liveFlow.imbalance300) === dirSign && Math.abs(liveFlow.imbalance300) >= 0.1;
    const alignment = liveFlow && aligned ? c01(Math.abs(liveFlow.imbalance300) / 0.3) * (liveFlow.volumeMultiple >= 1.2 ? 1 : 0.6) : 0;
    const huntScore = Math.round(
      25 * c01(unusual / 3) +
      20 * (total > 0 ? Math.abs(skew) : 0) +
      20 * c01(Math.log2(Math.max(1, growth)) / 2) +
      20 * alignment +
      15 * ((bestRow?.early.score ?? 0) / 100),
    );
    const reasons: string[] = [];
    if (unusual) reasons.push(`${unusual} عقد بنشاط غير طبيعي`);
    if (awakening) reasons.push(`${awakening} عقد استيقظ من الخمول`);
    if (total > 0 && direction !== "mixed") reasons.push(`${direction === "bullish" ? "الكول" : "البوت"} يسيطر على ${Math.round(Math.max(cv, pv) / total * 100)}% من حجم 15 دقيقة`);
    if (growth >= 2) reasons.push(`حجم الخيارات ${growth.toFixed(1)}× الـ 15 دقيقة السابقة`);
    if (liveFlow) reasons.push(aligned ? `تدفق السهم يؤكد (${Math.round(liveFlow.imbalance300 * 100)}% · ${liveFlow.volumeMultiple.toFixed(1)}×)` : `تدفق السهم لا يؤكد (${Math.round(liveFlow.imbalance300 * 100)}%)`);
    else reasons.push("لا يوجد تدفق حي للسهم");
    const uc = xs.find((r) => r.metrics.underlying)?.metrics.underlying ?? null;
    const earnIn = uc?.earningsAt ? (uc.earningsAt - (xs[0]?.metrics.now ?? Date.now())) / 86_400_000 : null;
    if (earnIn !== null && earnIn >= -0.5 && earnIn <= 14) reasons.push(`أرباح بعد ${Math.max(0, earnIn).toFixed(1)} يوم — خطر انهيار IV`);
    if (uc?.catalyst?.recent) reasons.push(`خبر حديث (${uc.catalyst.categoryAr ?? "عام"}) — النشاط قد يكون رد فعل`);
    else if (uc?.catalyst && unusual) reasons.push("نشاط بدون خبر معلن");
    if (uc?.mtf && uc.mtf.bias !== "NEUTRAL") reasons.push(`الفريمات ${uc.mtf.bias === "BULLISH" ? "صاعدة" : "هابطة"} ${uc.mtf.alignmentScore}%`);
    out.push({
      context: {
        earningsInDays: earnIn, newsRecent: uc?.catalyst ? uc.catalyst.recent : null, newsTone: uc?.catalyst?.tone ?? null,
        newsAgeHours: uc?.catalyst?.ageHours ?? null, mtfBias: uc?.mtf?.bias ?? null, mtfAlignment: uc?.mtf?.alignmentScore ?? null,
      },
      underlying: u, huntScore, direction, callVolume15m: cv, putVolume15m: pv, callPremium15m: cp, putPremium15m: pp, skew, growth,
      unusualContracts: unusual, awakeningContracts: awakening, whaleContracts: whales, trackedContracts: xs.length,
      best: bestRow ? { id: bestRow.contract.id, label: contractLabel(bestRow.contract), early: bestRow.early.score, whale: bestRow.whale.score, premium: bestRow.metrics.premium } : null,
      equity: liveFlow ? { imbalance300: liveFlow.imbalance300, volumeMultiple: liveFlow.volumeMultiple, aligned } : null,
      reasons,
    });
  }
  return out.sort((a, b) => b.huntScore - a.huntScore);
}

/**
 * Watchlist presets. Low-priced, heavily traded underlyings produce cheap
 * contracts that still carry meaningful delta — the best hunting ground for
 * $0.10–$0.30 premiums. Mega caps mostly offer cheap contracts far OTM.
 */
export const WATCHLIST_PRESETS: Record<string, { label: string; symbols: string[] }> = {
  cheap: { label: "عقود رخيصة (أسهم منخفضة السعر)", symbols: ["SOFI", "PLTR", "F", "NIO", "RIVN", "LCID", "MARA", "RIOT", "SNAP", "HOOD", "INTC", "AAL", "CCL", "T", "PFE"] },
  mega: { label: "الشركات الكبرى", symbols: ["SPY", "QQQ", "NVDA", "TSLA", "AAPL", "AMD", "AMZN", "META", "MSFT", "GOOGL"] },
  momentum: { label: "زخم عالٍ", symbols: ["TSLA", "NVDA", "AMD", "SMCI", "COIN", "MSTR", "PLTR", "ARM", "AVGO", "NFLX"] },
  smallcap: { label: "شركات صغيرة متقلبة", symbols: ["SOUN", "BBAI", "IONQ", "RGTI", "QBTS", "ACHR", "JOBY", "OPEN", "PLUG", "CHPT"] },
};
