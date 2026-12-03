// ============================================================
// SECTION #17 — OPTIONS INTELLIGENCE ENGINE (ALL CALL+PUT,
// LARGEST VOLUME, & BATCHED LARGE-DEAL / WHALE FLOW DETECTOR)
// Rejects cheap deep-OTM lottery contracts in "best" mode while
// exposing full CALL+PUT chain, dollar notional, and multi-strike batches.
// ============================================================

export interface RawOptionContract {
  contractSymbol: string;
  symbol?: string;
  type: "CALL" | "PUT";
  strike: number;
  expiration: string; // YYYY-MM-DD
  dte: number;
  bid: number;
  ask: number;
  lastPrice: number;
  volume: number;
  openInterest: number;
  impliedVolatility: number; // decimal e.g. 0.45
}

export type ContractQuality = "HIGH" | "MEDIUM" | "POOR";
export type OptionDirectionFilter = "ALL" | "CALL" | "PUT";

export interface RankedOptionContract {
  symbol: string;
  spot: number;
  contractSymbol: string;
  type: "CALL" | "PUT";
  strike: number;
  expiration: string;
  dte: number;
  bid: number;
  ask: number;
  mid: number;
  spreadPct: number;
  volume: number;
  openInterest: number;
  volOiRatio: number | null;
  /** Estimated traded option premium in USD: volume * mid * 100. */
  notionalUsd: number;
  isLargeBlock: boolean;
  isUoa: boolean;
  ivPct: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  score: number;
  quality: ContractQuality;
  qualityBadge: string;
  warnings: string[];
}

export interface BatchedOptionsCluster {
  symbol: string;
  spot: number;
  side: "CALL" | "PUT";
  batchCount: number;        // distinct active strikes/expirations on same side
  totalVolume: number;
  totalNotionalUsd: number;
  uoaCount: number;
  intensity: "HIGH" | "MEDIUM";
  strikesSummary: string;    // e.g. "55C 12/18 · 56C 12/18 · 56C 12/11"
  summaryAr: string;
  contracts: RankedOptionContract[];
}

export interface OptionsIntelligenceReport {
  symbol: string;
  spot: number;
  available: boolean;
  direction: OptionDirectionFilter;
  selectedExpiration: string; // "ALL" or YYYY-MM-DD
  availableExpirations: Array<{ date: string; dte: number }>;
  callVolume: number;
  putVolume: number;
  callNotionalUsd: number;
  putNotionalUsd: number;
  putCallRatio: number | null;
  unusualActivity: boolean;
  uoaContracts: Array<{
    type: "CALL" | "PUT";
    strike: number;
    expiration: string;
    volume: number;
    openInterest: number;
    volOiRatio: number;
    notionalUsd: number;
  }>;
  avgAtmIvPct: number | null;
  expectedMoveUsd: number | null;
  expectedMovePct: number | null;
  netGexProxy: number | null;
  /** Top-ranked quality opportunities (diversified across expirations). */
  contracts: RankedOptionContract[];
  /** Full CALL+PUT filtered contract set (up to 150) for full browsing. */
  allContracts: RankedOptionContract[];
  /** Largest contracts by volume & dollar notional. */
  largestByVolume: RankedOptionContract[];
  /** Detected multi-strike / multi-batch large-deal clusters (CALL & PUT). */
  batchedClusters: BatchedOptionsCluster[];
  recommended: RankedOptionContract | null;
  excludedDeepOtm: number;
  excludedWideSpread: number;
  noteAr: string;
}

function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax));
  return sign * y;
}

function normCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

export function calcBsGreeks(
  spot: number,
  strike: number,
  years: number,
  iv: number,
  side: "CALL" | "PUT",
  rate = 0.04,
): { delta: number; gamma: number; theta: number; vega: number } {
  if (Math.min(spot, strike, years, iv) <= 0) {
    return { delta: 0, gamma: 0, theta: 0, vega: 0 };
  }
  const sq = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + (iv * iv) / 2) * years) / (iv * sq);
  const d2 = d1 - iv * sq;
  const pdf = Math.exp((-d1 * d1) / 2) / Math.sqrt(2 * Math.PI);
  const cdelta = normCdf(d1);
  const delta = side === "CALL" ? cdelta : cdelta - 1;
  const gamma = pdf / (spot * iv * sq);
  const thetaC = -(spot * pdf * iv / (2 * sq) + rate * strike * Math.exp(-rate * years) * normCdf(d2)) / 365;
  const thetaP = -(spot * pdf * iv / (2 * sq) - rate * strike * Math.exp(-rate * years) * normCdf(-d2)) / 365;
  const vega = (spot * pdf * sq) / 100;
  return {
    delta: Number(delta.toFixed(3)),
    gamma: Number(gamma.toFixed(5)),
    theta: Number((side === "CALL" ? thetaC : thetaP).toFixed(4)),
    vega: Number(vega.toFixed(4)),
  };
}

function fmtUsdShort(n: number): string {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

/** Detect multi-strike / multi-expiry batched large-deal activity on CALL or PUT. */
export function detectBatchedOptionClusters(
  contracts: RankedOptionContract[],
): BatchedOptionsCluster[] {
  const groups = new Map<string, RankedOptionContract[]>();
  for (const c of contracts) {
    // Qualifies for batch tracking if meaningful volume or dollar premium
    const active = c.volume >= 150 || c.notionalUsd >= 40_000 || c.isUoa;
    if (!active) continue;
    const key = `${c.symbol}:${c.type}`;
    const arr = groups.get(key) ?? [];
    arr.push(c);
    groups.set(key, arr);
  }

  const out: BatchedOptionsCluster[] = [];
  for (const [, arr] of groups.entries()) {
    // Require >= 2 distinct contracts (multi-strike / multi-date batches) OR huge single whale cluster (>= $250K)
    arr.sort((a, b) => b.notionalUsd - a.notionalUsd || b.volume - a.volume);
    const totalVolume = arr.reduce((s, x) => s + x.volume, 0);
    const totalNotionalUsd = Math.round(arr.reduce((s, x) => s + x.notionalUsd, 0));
    const uoaCount = arr.filter((x) => x.isUoa).length;
    if (arr.length < 2 && totalNotionalUsd < 250_000) continue;
    if (totalVolume < 300 && totalNotionalUsd < 100_000) continue;

    const first = arr[0]!;
    const intensity: "HIGH" | "MEDIUM" =
      (arr.length >= 3 && totalNotionalUsd >= 300_000) || totalNotionalUsd >= 1_000_000 || uoaCount >= 2
        ? "HIGH"
        : "MEDIUM";
    const strikesSummary = arr
      .slice(0, 4)
      .map((x) => `${x.strike}${x.type[0]} ${x.expiration.slice(5)}`)
      .join(" · ");

    out.push({
      symbol: first.symbol,
      spot: first.spot,
      side: first.type,
      batchCount: arr.length,
      totalVolume,
      totalNotionalUsd,
      uoaCount,
      intensity,
      strikesSummary,
      summaryAr: `${first.type === "CALL" ? "دفعات شراء CALL" : "دفعات بيع PUT"} عبر ${arr.length} عقود · حجم ${totalVolume.toLocaleString("en-US")} · قيمة ~${fmtUsdShort(totalNotionalUsd)}`,
      contracts: arr.slice(0, 8),
    });
  }

  out.sort((a, b) => b.totalNotionalUsd - a.totalNotionalUsd || b.totalVolume - a.totalVolume);
  return out;
}

export function analyzeOptionsChain(
  symbol: string,
  spot: number,
  direction: OptionDirectionFilter,
  rawContracts: RawOptionContract[],
  opts?: {
    realizedVolPct?: number;
    timing?: string;
    selectedExpiration?: string;
    availableExpirations?: Array<{ date: string; dte: number }>;
    includeAllStrikes?: boolean;
  },
): OptionsIntelligenceReport {
  const selectedExpiration = opts?.selectedExpiration ?? "ALL";
  const availableExpirations = opts?.availableExpirations ?? [];

  if (!rawContracts.length || spot <= 0) {
    return {
      symbol,
      spot,
      available: false,
      direction,
      selectedExpiration,
      availableExpirations,
      callVolume: 0,
      putVolume: 0,
      callNotionalUsd: 0,
      putNotionalUsd: 0,
      putCallRatio: null,
      unusualActivity: false,
      uoaContracts: [],
      avgAtmIvPct: null,
      expectedMoveUsd: null,
      expectedMovePct: null,
      netGexProxy: null,
      contracts: [],
      allContracts: [],
      largestByVolume: [],
      batchedClusters: [],
      recommended: null,
      excludedDeepOtm: 0,
      excludedWideSpread: 0,
      noteAr: "سلسلة الخيارات غير متوفرة حالياً من المزود.",
    };
  }

  let callVolume = 0;
  let putVolume = 0;
  let callNotionalUsd = 0;
  let putNotionalUsd = 0;
  const uoaContracts: OptionsIntelligenceReport["uoaContracts"] = [];
  const atmIvs: number[] = [];
  let netGex = 0;
  let excludedDeepOtm = 0;
  let excludedWideSpread = 0;

  const rankedQuality: RankedOptionContract[] = [];
  const allFiltered: RankedOptionContract[] = [];

  const idealDte = opts?.timing === "EARLY" || opts?.timing === "PRE-BREAKOUT" ? 35 : 24;
  const targetDelta = 0.58;
  const rvPct = opts?.realizedVolPct ?? 35;

  for (const c of rawContracts) {
    const mid = c.bid > 0 && c.ask > 0 ? (c.bid + c.ask) / 2 : c.lastPrice;
    const notionalUsd = Math.round(Math.max(0, c.volume) * Math.max(0, mid) * 100);
    if (c.type === "CALL") {
      callVolume += c.volume;
      callNotionalUsd += notionalUsd;
    } else {
      putVolume += c.volume;
      putNotionalUsd += notionalUsd;
    }

    const moneyness = Math.abs(c.strike - spot) / spot;
    if (c.impliedVolatility > 0 && moneyness <= 0.08) {
      atmIvs.push(c.impliedVolatility * 100);
    }

    const isUoa = c.volume >= 300 && c.openInterest > 0 && c.volume / c.openInterest >= 2.0;
    if (isUoa) {
      uoaContracts.push({
        type: c.type,
        strike: c.strike,
        expiration: c.expiration,
        volume: c.volume,
        openInterest: c.openInterest,
        volOiRatio: Number((c.volume / c.openInterest).toFixed(2)),
        notionalUsd,
      });
    }

    const years = Math.max(c.dte, 1) / 365;
    const g = calcBsGreeks(spot, c.strike, years, Math.max(c.impliedVolatility, 0.05), c.type);
    netGex += (c.type === "CALL" ? 1 : -1) * g.gamma * c.openInterest * 100 * spot;

    if (direction !== "ALL" && c.type !== direction) continue;
    if (selectedExpiration === "ALL" && (c.dte < 1 || c.dte > 180)) continue;
    if (selectedExpiration !== "ALL" && c.expiration !== selectedExpiration) continue;
    if (mid <= 0) continue;

    const spreadPct = c.bid > 0 && c.ask >= c.bid ? ((c.ask - c.bid) / mid) * 100 : 100;
    const isDeepOtm = moneyness > 0.12 || Math.abs(g.delta) < 0.25;
    const isWideSpread = spreadPct > 25;

    const warnings: string[] = [];
    if (isDeepOtm) warnings.push("⚠️ Deep OTM");
    if (spreadPct > 10) warnings.push("⚠️ Spread Too Wide");
    if (c.volume < 20 && c.openInterest < 150) warnings.push("⚠️ Low Liquidity");
    const ivPct = Number((c.impliedVolatility * 100).toFixed(1));
    if (ivPct > rvPct * 1.55 && ivPct > 65) warnings.push("⚠️ Excessive IV");
    if (mid > 0 && Math.abs(g.theta) / mid > 0.045) warnings.push("⚠️ High Theta Risk");

    const deltaS = Math.max(0, 1 - Math.abs(Math.abs(g.delta) - targetDelta) / 0.35);
    const spreadS = Math.max(0, 1 - spreadPct / 18);
    const liqS = Math.min(1, Math.log1p(c.volume + c.openInterest) / 11);
    const dteS = Math.max(0, 1 - Math.abs(c.dte - idealDte) / 55);
    const ivS = ivPct <= rvPct * 1.3 ? 1 : Math.max(0.2, 1 - (ivPct - rvPct * 1.3) / 100);
    const score = Math.round(100 * (0.30 * deltaS + 0.25 * spreadS + 0.22 * liqS + 0.13 * dteS + 0.10 * ivS));

    const quality: ContractQuality =
      score >= 72 && warnings.length === 0 ? "HIGH" : score >= 52 && warnings.length <= 1 ? "MEDIUM" : "POOR";
    const qualityBadge =
      quality === "HIGH"
        ? "🟢 Contract Quality: High"
        : quality === "MEDIUM"
          ? "🟡 Contract Quality: Medium"
          : "🔴 Contract Quality: Poor";

    const item: RankedOptionContract = {
      symbol: c.symbol ?? symbol,
      spot,
      contractSymbol: c.contractSymbol,
      type: c.type,
      strike: c.strike,
      expiration: c.expiration,
      dte: c.dte,
      bid: Number(c.bid.toFixed(2)),
      ask: Number(c.ask.toFixed(2)),
      mid: Number(mid.toFixed(2)),
      spreadPct: Number(spreadPct.toFixed(2)),
      volume: c.volume,
      openInterest: c.openInterest,
      volOiRatio: c.openInterest > 0 ? Number((c.volume / c.openInterest).toFixed(2)) : null,
      notionalUsd,
      isLargeBlock: c.volume >= 500 || notionalUsd >= 100_000,
      isUoa,
      ivPct,
      delta: g.delta,
      gamma: g.gamma,
      theta: g.theta,
      vega: g.vega,
      score,
      quality,
      qualityBadge,
      warnings,
    };

    // Keep all liquid/active contracts in allFiltered (within 25% moneyness so huge whales aren't hidden)
    if (moneyness <= 0.25 && (c.volume > 0 || c.openInterest >= 20)) {
      allFiltered.push(item);
    }

    if (isDeepOtm) {
      excludedDeepOtm++;
      continue;
    }
    if (isWideSpread) {
      excludedWideSpread++;
      continue;
    }
    rankedQuality.push(item);
  }

  rankedQuality.sort((a, b) => b.score - a.score);
  uoaContracts.sort((a, b) => b.notionalUsd - a.notionalUsd || b.volOiRatio - a.volOiRatio);

  // Best opportunities diversified across dates & CALL/PUT
  let bestContracts: RankedOptionContract[];
  if (selectedExpiration === "ALL") {
    const perExpSide = new Map<string, number>();
    bestContracts = [];
    for (const c of rankedQuality) {
      const k = `${c.expiration}:${c.type}`;
      const n = perExpSide.get(k) ?? 0;
      if (n >= 2) continue;
      perExpSide.set(k, n + 1);
      bestContracts.push(c);
      if (bestContracts.length >= 16) break;
    }
  } else {
    bestContracts = rankedQuality.slice(0, 20);
  }

  const largestByVolume = [...allFiltered]
    .filter((c) => c.volume > 0)
    .sort((a, b) => b.notionalUsd - a.notionalUsd || b.volume - a.volume)
    .slice(0, 25);

  const batchedClusters = detectBatchedOptionClusters(allFiltered);

  const avgAtmIvPct = atmIvs.length ? Number((atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length).toFixed(1)) : null;
  const top = bestContracts[0] ?? null;
  const expDte = top?.dte ?? 30;
  const expectedMoveUsd =
    avgAtmIvPct != null ? Number((spot * (avgAtmIvPct / 100) * Math.sqrt(expDte / 365)).toFixed(2)) : null;
  const expectedMovePct =
    expectedMoveUsd != null ? Number(((expectedMoveUsd / spot) * 100).toFixed(2)) : null;

  return {
    symbol,
    spot,
    available: true,
    direction,
    selectedExpiration,
    availableExpirations,
    callVolume,
    putVolume,
    callNotionalUsd,
    putNotionalUsd,
    putCallRatio: callVolume + putVolume > 0 ? Number((putVolume / Math.max(callVolume, 1)).toFixed(2)) : null,
    unusualActivity: uoaContracts.length > 0,
    uoaContracts: uoaContracts.slice(0, 6),
    avgAtmIvPct,
    expectedMoveUsd,
    expectedMovePct,
    netGexProxy: Math.round(netGex),
    contracts: bestContracts,
    allContracts: allFiltered
      .sort((a, b) => b.volume - a.volume || b.score - a.score)
      .slice(0, 120),
    largestByVolume,
    batchedClusters,
    recommended: top,
    excludedDeepOtm,
    excludedWideSpread,
    noteAr: `إجمالي ${allFiltered.length} عقد (CALL+PUT) · استُبعد من «أقوى الفرص» ${excludedDeepOtm} عقد OTM عميق و${excludedWideSpread} سبريد واسع.`,
  };
}
