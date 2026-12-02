// ============================================================
// FORCE FLOW — Liquidation cascade + OI divergence + funding stretch
// Complements Crash Catch / Pre-Wave on perpetuals (works with few candles).
// ============================================================

import type { FlowBar, NormalizedLiquidation, OpenInterestPoint } from "@/lib/types/market";

export type ForceSide = "buy" | "sell" | "none";
export type ForcePhase = "idle" | "building" | "cascade" | "armed";

export interface ForceFactor {
  id: string;
  label: string;
  weight: number;
  detail: string;
}

export interface ForceFlowState {
  score: number;
  side: ForceSide;
  phase: ForcePhase;
  armed: boolean;
  label: string;
  summary: string;
  factors: ForceFactor[];
  /** Long liq notional in window (quote). */
  longLiqUsd: number;
  /** Short liq notional in window. */
  shortLiqUsd: number;
  oiChangePct: number | null;
  fundingBps: number | null;
  /** Spot has no OI/liq — tape/CVD proxies were used. */
  spotProxy: boolean;
  reasons: string[];
}

export const IDLE_FORCE_FLOW: ForceFlowState = {
  score: 0,
  side: "none",
  phase: "idle",
  armed: false,
  label: "لا ضغط قسري",
  summary: "لا تصفية متسلسلة أو تباعد OI بعد",
  factors: [],
  longLiqUsd: 0,
  shortLiqUsd: 0,
  oiChangePct: null,
  fundingBps: null,
  spotProxy: false,
  reasons: ["Building…"],
};

export interface ForceFlowInput {
  liquidations: NormalizedLiquidation[];
  oiHistory: OpenInterestPoint[];
  flowBars?: FlowBar[];
  price?: number | null;
  /** Primary funding rate (decimal per interval), optional. */
  fundingRate?: number | null;
  now?: number;
  /** Lookback for liquidations (ms). Default 5 minutes. */
  windowMs?: number;
  armAt?: number;
  /**
   * Spot markets have no liquidations/OI. When true, score aggressive
   * tape / CVD shocks as forced-flow proxies instead of staying at 0%.
   */
  spotMode?: boolean;
}

function sumLiq(liqs: NormalizedLiquidation[], side: "long" | "short"): number {
  return liqs.filter((l) => l.side === side).reduce((s, l) => s + (l.quoteVolume || 0), 0);
}

function oiChangePct(history: OpenInterestPoint[], now: number, lookbackMs: number): number | null {
  if (history.length < 4) return null;
  const latest = history[history.length - 1]!;
  const target = now - lookbackMs;
  let older = history[0]!;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]!.time <= target) {
      older = history[i]!;
      break;
    }
  }
  if (!older.openInterest || older.openInterest <= 0) return null;
  if (latest.time - older.time < lookbackMs * 0.4) return null;
  return ((latest.openInterest - older.openInterest) / older.openInterest) * 100;
}

function priceChangePct(bars: FlowBar[] | undefined, n = 300): number | null {
  if (!bars || bars.length < 10) return null;
  const slice = bars.slice(-Math.min(n, bars.length));
  const a = slice[0]!.close;
  const b = slice[slice.length - 1]!.close;
  if (!a || a <= 0) return null;
  return ((b - a) / a) * 100;
}

function spotTapeProxies(bars: FlowBar[] | undefined, now: number): ForceFactor[] {
  if (!bars || bars.length < 20) return [];
  const since = now - 5 * 60_000;
  const win = bars.filter((b) => b.time >= since);
  const slice = win.length >= 12 ? win : bars.slice(-40);
  if (slice.length < 12) return [];
  const factors: ForceFactor[] = [];
  const sellVol = slice.reduce((s, b) => s + b.sellVolume, 0);
  const buyVol = slice.reduce((s, b) => s + b.buyVolume, 0);
  const total = sellVol + buyVol;
  const delta = buyVol - sellVol;
  const cvd0 = slice[0]!.cvd;
  const cvd1 = slice[slice.length - 1]!.cvd;
  const cvdDelta = cvd1 - cvd0;
  const px0 = slice[0]!.close;
  const px1 = slice[slice.length - 1]!.close;
  const pxPct = px0 > 0 ? ((px1 - px0) / px0) * 100 : 0;

  // Aggressive sell wall while price soft → dump pressure proxy
  if (total > 0 && sellVol / total >= 0.62 && pxPct <= -0.05) {
    factors.push({
      id: "spot-sell-wall",
      label: "ضغط بيع سبوت",
      weight: sellVol / total >= 0.72 ? 26 : 18,
      detail: `${((sellVol / total) * 100).toFixed(0)}% بيع عدواني · سعر ${pxPct.toFixed(2)}%`,
    });
  }
  if (total > 0 && buyVol / total >= 0.62 && pxPct >= 0.05) {
    factors.push({
      id: "spot-buy-wall",
      label: "ضغط شراء سبوت",
      weight: buyVol / total >= 0.72 ? 26 : 18,
      detail: `${((buyVol / total) * 100).toFixed(0)}% شراء عدواني · سعر +${pxPct.toFixed(2)}%`,
    });
  }
  // CVD dump with rising price = absorption / fake rally
  if (cvdDelta < 0 && pxPct >= 0.08) {
    factors.push({
      id: "spot-cvd-div-bear",
      label: "تباعد CVD هابط",
      weight: 20,
      detail: `CVD ↓ مع سعر +${pxPct.toFixed(2)}% — صعود ضعيف (بديل OI)`,
    });
  }
  if (cvdDelta > 0 && pxPct <= -0.08) {
    factors.push({
      id: "spot-cvd-div-bull",
      label: "تباعد CVD صاعد",
      weight: 20,
      detail: `CVD ↑ مع سعر ${pxPct.toFixed(2)}% — هبوط ضعيف`,
    });
  }
  // Burst: last ~60s of bars heavily one-sided
  const burst = bars.filter((b) => b.time >= now - 60_000);
  if (burst.length >= 4) {
    const bSell = burst.reduce((s, b) => s + b.sellVolume, 0);
    const bBuy = burst.reduce((s, b) => s + b.buyVolume, 0);
    const bTot = bSell + bBuy;
    if (bTot > 0 && Math.max(bSell, bBuy) / bTot >= 0.7) {
      factors.push({
        id: bSell >= bBuy ? "spot-burst-sell" : "spot-burst-buy",
        label: bSell >= bBuy ? "انفجار بيع 60ث" : "انفجار شراء 60ث",
        weight: 22,
        detail: `شريط السبوت ${burst.length} · دلتا ${delta >= 0 ? "+" : ""}${delta.toFixed(0)}`,
      });
    }
  }
  return factors;
}

export function detectForceFlow(input: ForceFlowInput): ForceFlowState {
  const now = input.now ?? Date.now();
  const windowMs = input.windowMs ?? 5 * 60_000;
  const armAt = input.armAt ?? 55;
  const spotMode = Boolean(input.spotMode);
  const since = now - windowMs;
  const recent = spotMode ? [] : input.liquidations.filter((l) => l.timestamp >= since);
  const longLiqUsd = sumLiq(recent, "long");
  const shortLiqUsd = sumLiq(recent, "short");
  const factors: ForceFactor[] = [];

  if (spotMode) {
    factors.push(...spotTapeProxies(input.flowBars, now));
  }

  // Liquidation cascade (perps)
  const totalLiq = longLiqUsd + shortLiqUsd;
  if (longLiqUsd >= 50_000 && longLiqUsd >= shortLiqUsd * 1.4) {
    factors.push({
      id: "liq-longs",
      label: "تصفية لونق متسلسلة",
      weight: longLiqUsd >= 250_000 ? 28 : longLiqUsd >= 100_000 ? 22 : 16,
      detail: `$${compact(longLiqUsd)} لونق / 5د — ضغط بيع قسري`,
    });
  }
  if (shortLiqUsd >= 50_000 && shortLiqUsd >= longLiqUsd * 1.4) {
    factors.push({
      id: "liq-shorts",
      label: "تصفية شورت متسلسلة",
      weight: shortLiqUsd >= 250_000 ? 28 : shortLiqUsd >= 100_000 ? 22 : 16,
      detail: `$${compact(shortLiqUsd)} شورت / 5د — ضغط شراء قسري`,
    });
  }
  if (totalLiq >= 80_000 && Math.abs(longLiqUsd - shortLiqUsd) / Math.max(totalLiq, 1) < 0.25) {
    factors.push({
      id: "liq-both",
      label: "تصفية ثنائية",
      weight: 12,
      detail: `إجمالي $${compact(totalLiq)} — تقلب عنيف بدون اتجاه واضح`,
    });
  }

  // Burst density: many liqs in last 60s
  const last60 = recent.filter((l) => l.timestamp >= now - 60_000);
  const burstUsd = last60.reduce((s, l) => s + (l.quoteVolume || 0), 0);
  if (burstUsd >= 40_000 && last60.length >= 3) {
    const longBurst = sumLiq(last60, "long");
    const shortBurst = sumLiq(last60, "short");
    factors.push({
      id: "liq-burst",
      label: "انفجار تصفية 60ث",
      weight: burstUsd >= 150_000 ? 24 : 18,
      detail: `${last60.length} تصفية · $${compact(burstUsd)} · ${longBurst >= shortBurst ? "لونق" : "شورت"}`,
    });
  }

  const oi5 = spotMode ? null : oiChangePct(input.oiHistory, now, 5 * 60_000);
  const px5 = priceChangePct(input.flowBars, 300);

  // OI divergence (perps only): price↑ + OI↓ = weak rally (dump risk)
  if (!spotMode && oi5 != null && px5 != null) {
    if (px5 >= 0.08 && oi5 <= -0.15) {
      factors.push({
        id: "oi-div-bear",
        label: "تباعد OI هابط",
        weight: 20,
        detail: `سعر +${px5.toFixed(2)}% مع OI ${oi5.toFixed(2)}% — صعود ضعيف`,
      });
    } else if (px5 <= -0.08 && oi5 <= -0.15) {
      factors.push({
        id: "oi-cover",
        label: "إغلاق مراكز مع الهبوط",
        weight: 14,
        detail: `سعر ${px5.toFixed(2)}% · OI ${oi5.toFixed(2)}% — تغطية قد تنعكس صعوداً`,
      });
    } else if (px5 >= 0.08 && oi5 >= 0.2) {
      factors.push({
        id: "oi-long-build",
        label: "بناء لونق مع الصعود",
        weight: 12,
        detail: `OI +${oi5.toFixed(2)}% مع السعر — وقود تصفية لاحقاً`,
      });
    } else if (px5 <= -0.08 && oi5 >= 0.2) {
      factors.push({
        id: "oi-short-build",
        label: "بناء شورت مع الهبوط",
        weight: 12,
        detail: `OI +${oi5.toFixed(2)}% مع الهبوط — وقود سكويز`,
      });
    }
  }

  const funding = spotMode ? null : input.fundingRate;
  let fundingBps: number | null = null;
  if (funding != null && Number.isFinite(funding)) {
    fundingBps = funding * 10_000;
    if (fundingBps >= 8) {
      factors.push({
        id: "fund-long",
        label: "تمويل مرتفع للونق",
        weight: fundingBps >= 15 ? 14 : 10,
        detail: `${fundingBps.toFixed(1)} bps — ازدحام لونق`,
      });
    } else if (fundingBps <= -8) {
      factors.push({
        id: "fund-short",
        label: "تمويل مرتفع للشورت",
        weight: fundingBps <= -15 ? 14 : 10,
        detail: `${fundingBps.toFixed(1)} bps — ازدحام شورت`,
      });
    }
  }

  // Delta agreement with forced flow (perps)
  if (!spotMode && input.flowBars && input.flowBars.length >= 30) {
    const win = input.flowBars.slice(-60);
    const delta = win.reduce((s, b) => s + (b.buyVolume - b.sellVolume), 0);
    if (longLiqUsd >= 50_000 && delta < 0) {
      factors.push({
        id: "delta-agree-sell",
        label: "دلتا توافق التصفية",
        weight: 12,
        detail: "دلتا سالبة مع تصفية لونق",
      });
    }
    if (shortLiqUsd >= 50_000 && delta > 0) {
      factors.push({
        id: "delta-agree-buy",
        label: "دلتا توافق السكويز",
        weight: 12,
        detail: "دلتا موجبة مع تصفية شورت",
      });
    }
  }

  const score = Math.max(0, Math.min(100, Math.round(factors.reduce((s, f) => s + f.weight, 0) * 0.9)));

  let sellVotes = 0;
  let buyVotes = 0;
  for (const f of factors) {
    if (
      [
        "liq-longs",
        "oi-div-bear",
        "fund-long",
        "delta-agree-sell",
        "oi-long-build",
        "liq-burst",
        "spot-sell-wall",
        "spot-cvd-div-bear",
        "spot-burst-sell",
      ].includes(f.id)
    ) {
      if (f.id === "liq-burst") {
        const longBurst = sumLiq(last60, "long");
        const shortBurst = sumLiq(last60, "short");
        if (longBurst >= shortBurst) sellVotes += 2;
        else buyVotes += 2;
      } else if (f.id === "oi-long-build") sellVotes += 1;
      else sellVotes += 2;
    }
    if (
      [
        "liq-shorts",
        "oi-cover",
        "fund-short",
        "delta-agree-buy",
        "oi-short-build",
        "spot-buy-wall",
        "spot-cvd-div-bull",
        "spot-burst-buy",
      ].includes(f.id)
    ) {
      buyVotes += f.id === "oi-short-build" ? 1 : 2;
    }
  }

  const side: ForceSide =
    sellVotes > buyVotes
      ? "sell"
      : buyVotes > sellVotes
        ? "buy"
        : totalLiq > 0
          ? longLiqUsd >= shortLiqUsd
            ? "sell"
            : "buy"
          : "none";

  const hasCascade = factors.some(
    (f) =>
      (f.id.startsWith("liq-") && f.weight >= 18) ||
      (f.id.startsWith("spot-") && f.weight >= 18),
  );
  const hasStruct = factors.some(
    (f) => f.id.startsWith("oi-") || f.id.startsWith("fund-") || f.id.startsWith("spot-cvd"),
  );
  let phase: ForcePhase = "idle";
  if (score >= armAt && hasCascade) phase = "armed";
  else if (hasCascade) phase = "cascade";
  else if (score >= 28 || hasStruct) phase = "building";

  const armed = phase === "armed" && side !== "none";

  const label = armed
    ? side === "sell"
      ? `ضغط بيع قسري ${score}%`
      : `ضغط شراء قسري ${score}%`
    : phase === "cascade"
      ? spotMode
        ? `شريط عدواني ${score}%`
        : `تصفية نشطة ${score}%`
      : phase === "building"
        ? `بناء ضغط ${score}%`
        : `لا ضغط قسري`;

  const summary = armed
    ? spotMode
      ? side === "sell"
        ? "ضغط بيع سبوت / تباعد CVD — سقوط مدعوم بتدفق عدواني"
        : "ضغط شراء سبوت / تباعد CVD — صعود مدعوم بتدفق عدواني"
      : side === "sell"
        ? "تصفية لونق / تباعد OI — سقوط عمودي مدعوم بضغط قسري"
        : "تصفية شورت / تغطية — صعود عمودي (سكويز) مدعوم بضغط قسري"
    : phase === "cascade"
      ? spotMode
        ? "تدفق سبوت عدواني جارٍ — راقب استمرار الضغط"
        : "تصفيات جارية — راقب استمرار السلسلة قبل الدخول"
      : phase === "building"
        ? spotMode
          ? "إشارات شريط/CVD تتشكّل (سبوت بلا تصفية/OI)"
          : "إشارات OI/تمويل تتشكّل بدون سلسلة تصفية كاملة"
        : spotMode
          ? "سبوت: لا ضغط عدواني واضح من الشريط أو CVD بعد"
          : "لا ضغط قسري واضح من التصفية أو الفائدة المفتوحة";

  return {
    score,
    side,
    phase,
    armed,
    label,
    summary,
    factors: factors.sort((a, b) => b.weight - a.weight).slice(0, 6),
    longLiqUsd,
    shortLiqUsd,
    oiChangePct: oi5,
    fundingBps,
    spotProxy: spotMode,
    reasons: factors.length
      ? factors
          .sort((a, b) => b.weight - a.weight)
          .slice(0, 4)
          .map((f) => f.label)
      : ["لا عوامل"],
  };
}

function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(0);
}
