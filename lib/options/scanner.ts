/**
 * Cheap Contract Scanner configuration: price buckets, filters and
 * sensitivity modes. Filters decide eligibility for ranking/alerts; poor
 * contracts are either excluded or kept with explicit downgrade notes.
 */
import type { OptionRight } from "./types";
import type { LotteryClass, TrapLevel } from "./scoring";

export const PRICE_BUCKETS = [
  { id: "0.01-0.09", label: "$0.01–$0.09", min: 0.01, max: 0.0999 },
  { id: "0.10-0.19", label: "$0.10–$0.19", min: 0.1, max: 0.1999 },
  { id: "0.20-0.30", label: "$0.20–$0.30", min: 0.2, max: 0.3 },
  { id: "0.31-0.50", label: "$0.31–$0.50", min: 0.3001, max: 0.5 },
  { id: "0.51-1.00", label: "$0.51–$1.00", min: 0.5001, max: 0.9999 },
  { id: "1.00+", label: "$1.00+", min: 1.0, max: Number.POSITIVE_INFINITY },
] as const;
export type PriceBucketId = (typeof PRICE_BUCKETS)[number]["id"];

export function priceBucket(price: number | null): PriceBucketId | null {
  if (price === null || !(price > 0)) return null;
  return PRICE_BUCKETS.find((b) => price >= b.min && price <= b.max)?.id ?? (price < 0.01 ? "0.01-0.09" : null);
}

export type SensitivityMode = "conservative" | "balanced" | "aggressive" | "ultra-early";

export interface HunterConfig {
  mode: SensitivityMode;
  premiumMin: number;
  premiumMax: number;
  dteMin: number;
  dteMax: number;
  rights: OptionRight[];
  minVolume: number;
  minOpenInterest: number;
  maxSpreadPct: number;
  minAbsDelta: number;
  maxIv: number;
  minWhale: number;
  minEarly: number;
  minQuality: number;
  /** Exclude contracts at or above this trap level. */
  excludeTrapAtOrAbove: TrapLevel | null;
  /** Exclude lottery classes; in aggressive modes they are kept but labeled. */
  excludeLottery: LotteryClass[];
  requireUnderlyingConfirmation: boolean;
  alertMinWhale: number;
  alertMinEarly: number;
  alertCooldownMs: number;
  /** Unusual-activity ratio vs contract baseline. */
  unusualVolumeRatio: number;
  minUnusualVolume: number;
}

export const DEFAULT_HUNTER_CONFIG: HunterConfig = {
  mode: "balanced",
  premiumMin: 0.1,
  premiumMax: 0.3,
  dteMin: 3,
  dteMax: 45,
  rights: ["call", "put"],
  minVolume: 0,
  minOpenInterest: 0,
  maxSpreadPct: 50,
  minAbsDelta: 0,
  maxIv: 5,
  minWhale: 0,
  minEarly: 0,
  minQuality: 0,
  excludeTrapAtOrAbove: "Extreme Trap Risk",
  excludeLottery: ["EXTREME LOTTERY RISK"],
  requireUnderlyingConfirmation: false,
  alertMinWhale: 65,
  alertMinEarly: 60,
  alertCooldownMs: 5 * 60_000,
  unusualVolumeRatio: 3,
  minUnusualVolume: 20,
};

export const SENSITIVITY_PRESETS: Record<SensitivityMode, Partial<HunterConfig>> = {
  conservative: {
    maxSpreadPct: 15, minOpenInterest: 200, minVolume: 100, minQuality: 60, minAbsDelta: 0.15,
    excludeTrapAtOrAbove: "Moderate Trap Risk", excludeLottery: ["LOTTERY", "EXTREME LOTTERY RISK", "SPECULATIVE"],
    requireUnderlyingConfirmation: true, alertMinWhale: 75, alertMinEarly: 70, unusualVolumeRatio: 4, minUnusualVolume: 50,
  },
  balanced: {},
  aggressive: {
    maxSpreadPct: 60, minQuality: 0, excludeTrapAtOrAbove: null, excludeLottery: [],
    alertMinWhale: 55, alertMinEarly: 50, unusualVolumeRatio: 2.5, minUnusualVolume: 10,
  },
  "ultra-early": {
    maxSpreadPct: 80, minQuality: 0, excludeTrapAtOrAbove: null, excludeLottery: [],
    alertMinWhale: 40, alertMinEarly: 45, unusualVolumeRatio: 2, minUnusualVolume: 5, alertCooldownMs: 3 * 60_000,
  },
};

export function configForMode(mode: SensitivityMode, overrides: Partial<HunterConfig> = {}): HunterConfig {
  return { ...DEFAULT_HUNTER_CONFIG, ...SENSITIVITY_PRESETS[mode], ...overrides, mode };
}

const TRAP_ORDER: TrapLevel[] = ["Low Trap Risk", "Moderate Trap Risk", "High Trap Risk", "Extreme Trap Risk"];

export interface EligibilityInput {
  right: OptionRight;
  premium: number | null;
  dte: number;
  dayVolume: number | null;
  openInterest: number | null;
  spreadPct: number | null;
  hasBid: boolean;
  delta: number | null;
  iv: number | null;
  whale: number;
  early: number;
  quality: number;
  trapLevel: TrapLevel;
  lottery: LotteryClass;
  underlyingConfirmed: boolean;
}

export interface Eligibility { eligible: boolean; excluded: string[]; warnings: string[] }

/** Coarse pre-filter used before a contract is tracked at all (cheap, wide). */
export function inScanUniverse(premium: number | null, dte: number, right: OptionRight, cfg: HunterConfig): boolean {
  if (!cfg.rights.includes(right)) return false;
  if (!Number.isFinite(dte) || dte < Math.max(0, cfg.dteMin - 1) || dte > cfg.dteMax + 1) return false;
  if (premium === null) return false;
  return premium >= cfg.premiumMin * 0.5 && premium <= cfg.premiumMax * 1.5;
}

export function evaluateEligibility(x: EligibilityInput, cfg: HunterConfig): Eligibility {
  const excluded: string[] = [];
  const warnings: string[] = [];
  const ex = (cond: boolean, msg: string) => { if (cond) excluded.push(msg); };
  ex(!cfg.rights.includes(x.right), `${x.right.toUpperCase()} filtered`);
  ex(x.premium === null, "No price");
  ex(x.premium !== null && (x.premium < cfg.premiumMin || x.premium > cfg.premiumMax), `Premium outside $${cfg.premiumMin}–$${cfg.premiumMax}`);
  ex(x.dte < cfg.dteMin || x.dte > cfg.dteMax, `DTE outside ${cfg.dteMin}–${cfg.dteMax}`);
  ex((x.dayVolume ?? 0) < cfg.minVolume, `Volume < ${cfg.minVolume}`);
  ex(cfg.minOpenInterest > 0 && (x.openInterest ?? 0) < cfg.minOpenInterest, `OI < ${cfg.minOpenInterest}`);
  ex(x.spreadPct !== null && x.spreadPct > cfg.maxSpreadPct, `Spread > ${cfg.maxSpreadPct}%`);
  ex(cfg.minAbsDelta > 0 && (x.delta === null || Math.abs(x.delta) < cfg.minAbsDelta), `|Delta| < ${cfg.minAbsDelta}`);
  ex(x.iv !== null && x.iv > cfg.maxIv, `IV > ${Math.round(cfg.maxIv * 100)}%`);
  ex(x.whale < cfg.minWhale, `Whale < ${cfg.minWhale}`);
  ex(x.early < cfg.minEarly, `Early < ${cfg.minEarly}`);
  ex(x.quality < cfg.minQuality, `Quality < ${cfg.minQuality}`);
  if (cfg.excludeTrapAtOrAbove) ex(TRAP_ORDER.indexOf(x.trapLevel) >= TRAP_ORDER.indexOf(cfg.excludeTrapAtOrAbove), x.trapLevel);
  ex(cfg.excludeLottery.includes(x.lottery), x.lottery);
  ex(cfg.requireUnderlyingConfirmation && !x.underlyingConfirmed, "No underlying confirmation");
  if (!x.hasBid) warnings.push("No Bid");
  if (x.lottery !== "QUALITY CHEAP CONTRACT") warnings.push(x.lottery);
  if (TRAP_ORDER.indexOf(x.trapLevel) >= 2) warnings.push(x.trapLevel);
  if (x.dte < 5) warnings.push("Near expiration");
  return { eligible: excluded.length === 0, excluded, warnings };
}
