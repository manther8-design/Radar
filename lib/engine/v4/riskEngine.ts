// ============================================================
// SECTION #19 — RISK MANAGEMENT ENGINE
// Position Sizing, Risk/Trade, Daily Loss Guardrail, Max Positions,
// Sector Correlation Exposure, Volatility Scaling, & Risk of Ruin.
// ============================================================

import { sectorForSymbol } from "@/lib/engine/v4/marketContext";

export interface RiskConfig {
  accountEquity: number;
  riskPerTradePct: number;     // e.g. 1.0%
  maxDailyLossPct: number;     // e.g. 3.0%
  maxOpenPositions: number;    // e.g. 4
  maxSectorPositions: number;  // e.g. 2 correlated positions in same sector
  maxExposurePct: number;      // e.g. 25% of equity per single stock
  dailyRealizedLoss: number;   // positive dollar loss already incurred today
  openPositions: Array<{ symbol: string; notional: number }>;
}

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  accountEquity: 25_000,
  riskPerTradePct: 1.0,
  maxDailyLossPct: 3.0,
  maxOpenPositions: 4,
  maxSectorPositions: 2,
  maxExposurePct: 25,
  dailyRealizedLoss: 0,
  openPositions: [],
};

export interface RiskAssessmentInput {
  symbol: string;
  entryPrice: number;
  stopLoss: number | null;
  targetPrice: number | null;
  atrPct: number;              // ATR / price * 100
  vixPrice?: number | null;
  spreadPct?: number | null;
  dataConfidenceScore: number;
  optionMidPrice?: number | null; // optional: compute option contract sizing too
}

export interface RiskAssessmentReport {
  allowed: boolean;
  riskBudgetUsd: number;
  volatilityScale: number;     // 0.5..1.0 (reduces size in high volatility)
  adjustedRiskUsd: number;
  stopDistanceUsd: number | null;
  stopDistancePct: number | null;
  riskReward: number | null;
  recommendedShares: number;
  positionNotionalUsd: number;
  portfolioExposurePct: number;
  recommendedContracts: number | null;
  sectorEtf: string;
  sectorOpenCount: number;
  riskOfRuinPct: number;
  blockedReasonsAr: string[];
  warningsAr: string[];
}

export function evaluateRiskPlan(
  input: RiskAssessmentInput,
  cfg: RiskConfig = DEFAULT_RISK_CONFIG,
): RiskAssessmentReport {
  const blockedReasonsAr: string[] = [];
  const warningsAr: string[] = [];

  const equity = Math.max(cfg.accountEquity, 100);
  const maxDailyLossUsd = (equity * cfg.maxDailyLossPct) / 100;
  const baseRiskUsd = (equity * cfg.riskPerTradePct) / 100;

  // Volatility size scaling: reduce size automatically when stock ATR% or VIX is elevated
  let volScale = 1.0;
  if (input.atrPct >= 6 || (input.vixPrice != null && input.vixPrice >= 28)) {
    volScale = 0.5;
    warningsAr.push("تقلب مرتفع جداً — تم تخفيض حجم الصفقة تلقائياً إلى 50%");
  } else if (input.atrPct >= 3.8 || (input.vixPrice != null && input.vixPrice >= 22)) {
    volScale = 0.75;
    warningsAr.push("تقلب مرتفع — تم تخفيض حجم الصفقة تلقائياً إلى 75%");
  }
  const adjustedRiskUsd = Number((baseRiskUsd * volScale).toFixed(2));

  const stopDistanceUsd =
    input.stopLoss != null && input.entryPrice > 0
      ? Number(Math.abs(input.entryPrice - input.stopLoss).toFixed(2))
      : null;
  const stopDistancePct =
    stopDistanceUsd != null && input.entryPrice > 0
      ? Number(((stopDistanceUsd / input.entryPrice) * 100).toFixed(2))
      : null;

  const riskReward =
    stopDistanceUsd && stopDistanceUsd > 0 && input.targetPrice != null
      ? Number((Math.abs(input.targetPrice - input.entryPrice) / stopDistanceUsd).toFixed(2))
      : null;

  // Hard Protection Rules
  if (cfg.dailyRealizedLoss >= maxDailyLossUsd) {
    blockedReasonsAr.push(`تجاوز حد الخسارة اليومي ($${cfg.dailyRealizedLoss.toFixed(0)} / $${maxDailyLossUsd.toFixed(0)})`);
  }
  if (cfg.openPositions.length >= cfg.maxOpenPositions) {
    blockedReasonsAr.push(`وصلت للحد الأقصى للصفقات المفتوحة (${cfg.openPositions.length}/${cfg.maxOpenPositions})`);
  }
  if (stopDistanceUsd == null || stopDistanceUsd <= 0) {
    blockedReasonsAr.push("لا يوجد وقف خسارة منطقي لحساب حجم الصفقة");
  } else if (stopDistancePct != null && stopDistancePct > 10) {
    blockedReasonsAr.push(`مسافة وقف الخسارة واسعة جداً (${stopDistancePct}%)`);
  }
  if (riskReward !== null && riskReward < 1.3) {
    blockedReasonsAr.push(`نسبة العائد للمخاطرة منخفضة (1:${riskReward})`);
  }
  if (input.spreadPct != null && input.spreadPct > 15) {
    blockedReasonsAr.push(`السبريد مرتفع جداً (${input.spreadPct.toFixed(1)}%)`);
  }
  if (input.dataConfidenceScore < 38) {
    blockedReasonsAr.push(`ضعف جودة البيانات (${input.dataConfidenceScore}/100)`);
  }

  // Correlated Sector Exposure check
  const sec = sectorForSymbol(input.symbol);
  const sectorOpenCount = cfg.openPositions.filter((p) => sectorForSymbol(p.symbol).etf === sec.etf).length;
  if (sectorOpenCount >= cfg.maxSectorPositions) {
    warningsAr.push(`تركّز قطاعي مرتفع: لديك ${sectorOpenCount} صفقات مفتوحة في قطاع ${sec.ar} (${sec.etf})`);
  }

  // Share sizing capped by both risk budget and max single-position exposure %
  const maxNotional = (equity * cfg.maxExposurePct) / 100;
  let shares = 0;
  if (stopDistanceUsd && stopDistanceUsd > 0 && input.entryPrice > 0) {
    const byRisk = Math.floor(adjustedRiskUsd / stopDistanceUsd);
    const byExposure = Math.floor(maxNotional / input.entryPrice);
    shares = Math.max(0, Math.min(byRisk, byExposure));
  }
  const notional = Number((shares * input.entryPrice).toFixed(2));
  const openNotional = cfg.openPositions.reduce((s, p) => s + p.notional, 0);
  const portfolioExposurePct = Number((((openNotional + notional) / equity) * 100).toFixed(1));

  // Option contract sizing (1 contract = 100 * premium; assume max 50% stop on premium)
  let recommendedContracts: number | null = null;
  if (input.optionMidPrice && input.optionMidPrice > 0) {
    const riskPerContract = input.optionMidPrice * 100 * 0.5;
    recommendedContracts = Math.max(0, Math.floor(adjustedRiskUsd / Math.max(riskPerContract, 1)));
  }

  // Approximate Risk of Ruin (classic exponential bound assuming 48% baseline win rate at current R:R)
  const rr = Math.max(riskReward ?? 1.5, 0.5);
  const p = 0.48;
  const edge = p * rr - (1 - p);
  const riskFrac = (cfg.riskPerTradePct * volScale) / 100;
  const unitsToDrawdown = Math.max(1, 0.25 / Math.max(riskFrac, 0.002)); // 25% drawdown threshold
  const ror =
    edge <= 0
      ? 95
      : Number((Math.min(1, Math.pow((1 - p) / (p * rr), unitsToDrawdown * 0.5)) * 100).toFixed(2));

  return {
    allowed: blockedReasonsAr.length === 0 && shares > 0,
    riskBudgetUsd: Number(baseRiskUsd.toFixed(2)),
    volatilityScale: volScale,
    adjustedRiskUsd,
    stopDistanceUsd,
    stopDistancePct,
    riskReward,
    recommendedShares: shares,
    positionNotionalUsd: notional,
    portfolioExposurePct,
    recommendedContracts,
    sectorEtf: sec.etf,
    sectorOpenCount,
    riskOfRuinPct: ror,
    blockedReasonsAr,
    warningsAr,
  };
}
