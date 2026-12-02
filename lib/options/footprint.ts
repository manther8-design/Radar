/**
 * Multi-Strike Footprint and Expiration Cluster analysis. Works on recent
 * per-contract activity; it describes where volume concentrates and how it
 * shifts. It does NOT infer opening vs closing positions.
 */
import type { OptionRight } from "./types";

export interface FootprintInput {
  id: string;
  underlying: string;
  right: OptionRight;
  strike: number;
  expiration: string;
  /** Recent volume (e.g. 15m). */
  recentVolume: number;
  /** Volume in the preceding window of the same length. */
  priorVolume: number;
  premium: number;
  whale: number;
  volumeRatio: number;
}

export type WhaleLevel = "Low" | "Medium" | "High";

export interface StrikeRow { strike: number; volume: number; priorVolume: number; premium: number; whaleLevel: WhaleLevel; unusual: boolean }

export interface StrikeFootprint {
  underlying: string;
  expiration: string;
  right: OptionRight;
  rows: StrikeRow[];
  totalVolume: number;
  concentrationStrike: number | null;
  /** Top strike share of recent volume, 0..1. */
  concentration: number;
  adjacentCluster: number[] | null;
  /** Volume-weighted strike now vs prior window (positive = moving up). */
  activityShift: number | null;
  premiumMigration: number | null;
  patterns: string[];
}

const whaleLevel = (s: number): WhaleLevel => (s >= 65 ? "High" : s >= 40 ? "Medium" : "Low");

export function multiStrikeFootprint(inputs: FootprintInput[], minUnusualRatio = 3): StrikeFootprint[] {
  const groups = new Map<string, FootprintInput[]>();
  for (const x of inputs) {
    const k = `${x.underlying}|${x.expiration}|${x.right}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(x);
  }
  const out: StrikeFootprint[] = [];
  for (const [k, xs] of groups) {
    const [underlying, expiration, right] = k.split("|") as [string, string, OptionRight];
    const rows: StrikeRow[] = xs
      .map((x) => ({ strike: x.strike, volume: x.recentVolume, priorVolume: x.priorVolume, premium: x.premium, whaleLevel: whaleLevel(x.whale), unusual: x.volumeRatio >= minUnusualRatio && x.recentVolume > 0 }))
      .sort((a, b) => a.strike - b.strike);
    const total = rows.reduce((s, r) => s + r.volume, 0);
    const prior = rows.reduce((s, r) => s + r.priorVolume, 0);
    const top = rows.reduce<StrikeRow | null>((m, r) => (!m || r.volume > m.volume ? r : m), null);
    const concentration = total > 0 && top ? top.volume / total : 0;
    // Longest run of adjacent unusual strikes.
    let best: number[] = [], cur: number[] = [];
    for (const r of rows) {
      if (r.unusual) { cur.push(r.strike); if (cur.length > best.length) best = [...cur]; }
      else cur = [];
    }
    const vwStrike = (key: "volume" | "priorVolume") => {
      const v = rows.reduce((s, r) => s + r[key], 0);
      return v > 0 ? rows.reduce((s, r) => s + r.strike * r[key], 0) / v : null;
    };
    const nowC = vwStrike("volume"), priorC = vwStrike("priorVolume");
    const premNow = total > 0 ? rows.reduce((s, r) => s + r.premium * r.volume, 0) / total : null;
    const premPrior = prior > 0 ? rows.reduce((s, r) => s + r.premium * r.priorVolume, 0) / prior : null;
    const patterns: string[] = [];
    if (concentration >= 0.4 && total > 0) patterns.push("Strike Concentration");
    if (best.length >= 3) patterns.push(right === "call" ? "Call Cluster" : "Put Cluster", "Adjacent Strike Cluster");
    const shift = nowC !== null && priorC !== null ? nowC - priorC : null;
    const step = rows.length > 1 ? (rows[rows.length - 1].strike - rows[0].strike) / (rows.length - 1) : 0;
    if (shift !== null && step > 0 && Math.abs(shift) >= step) patterns.push(shift > 0 ? "Activity Shift Up (Strike Rotation)" : "Activity Shift Down (Strike Rotation)");
    if (premNow !== null && premPrior !== null && premPrior > 0 && Math.abs(premNow / premPrior - 1) > 0.3) patterns.push("Premium Migration");
    out.push({
      underlying, expiration, right, rows, totalVolume: total,
      concentrationStrike: top && total > 0 ? top.strike : null, concentration,
      adjacentCluster: best.length >= 2 ? best : null, activityShift: shift,
      premiumMigration: premNow !== null && premPrior !== null ? premNow - premPrior : null, patterns,
    });
  }
  return out.sort((a, b) => b.totalVolume - a.totalVolume);
}

export interface ExpirationCluster {
  underlying: string;
  right: OptionRight;
  byExpiration: Array<{ expiration: string; volume: number; priorVolume: number; kind: "weekly" | "monthly"; unusualContracts: number }>;
  concentratedExpiration: string | null;
  concentration: number;
  multipleClusters: boolean;
  migration: "nearer" | "further" | null;
  sameStrikeDifferentExpiration: number[];
  patterns: string[];
}

/** Standard monthly = third Friday of the month. */
export function isMonthlyExpiration(expiration: string): boolean {
  const [y, m, d] = expiration.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCDay() === 5 && d >= 15 && d <= 21;
}

export function expirationClusters(inputs: FootprintInput[], minUnusualRatio = 3): ExpirationCluster[] {
  const groups = new Map<string, FootprintInput[]>();
  for (const x of inputs) {
    const k = `${x.underlying}|${x.right}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(x);
  }
  const out: ExpirationCluster[] = [];
  for (const [k, xs] of groups) {
    const [underlying, right] = k.split("|") as [string, OptionRight];
    const byExp = new Map<string, { volume: number; priorVolume: number; unusualContracts: number; strikes: Set<number> }>();
    for (const x of xs) {
      const e = byExp.get(x.expiration) ?? { volume: 0, priorVolume: 0, unusualContracts: 0, strikes: new Set<number>() };
      e.volume += x.recentVolume;
      e.priorVolume += x.priorVolume;
      if (x.volumeRatio >= minUnusualRatio && x.recentVolume > 0) { e.unusualContracts++; e.strikes.add(x.strike); }
      byExp.set(x.expiration, e);
    }
    const rows = [...byExp.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([expiration, v]) => ({
      expiration, volume: v.volume, priorVolume: v.priorVolume, kind: (isMonthlyExpiration(expiration) ? "monthly" : "weekly") as "weekly" | "monthly", unusualContracts: v.unusualContracts,
    }));
    const total = rows.reduce((s, r) => s + r.volume, 0);
    const top = rows.reduce<(typeof rows)[number] | null>((m, r) => (!m || r.volume > m.volume ? r : m), null);
    const clusters = rows.filter((r) => r.unusualContracts > 0).length;
    const idx = (key: "volume" | "priorVolume") => {
      const v = rows.reduce((s, r) => s + r[key], 0);
      return v > 0 ? rows.reduce((s, r, i) => s + i * r[key], 0) / v : null;
    };
    const nowI = idx("volume"), priorI = idx("priorVolume");
    const migration = nowI !== null && priorI !== null && Math.abs(nowI - priorI) >= 0.5 ? (nowI < priorI ? "nearer" : "further") : null;
    const strikeCounts = new Map<number, number>();
    for (const v of byExp.values()) for (const s of v.strikes) strikeCounts.set(s, (strikeCounts.get(s) ?? 0) + 1);
    const sameStrike = [...strikeCounts.entries()].filter(([, n]) => n >= 2).map(([s]) => s).sort((a, b) => a - b);
    const concentration = total > 0 && top ? top.volume / total : 0;
    const patterns: string[] = [];
    if (concentration >= 0.5 && total > 0) patterns.push("Concentrated Expiration Activity");
    if (clusters >= 2) patterns.push("Multiple Expiration Clusters");
    if (migration) patterns.push(`Activity Migration (${migration})`);
    if (sameStrike.length) patterns.push("Same Strike Different Expiration");
    if (rows.some((r) => r.unusualContracts >= 2)) patterns.push("Same Expiration Different Strike");
    out.push({ underlying, right, byExpiration: rows, concentratedExpiration: top && total > 0 ? top.expiration : null, concentration, multipleClusters: clusters >= 2, migration, sameStrikeDifferentExpiration: sameStrike, patterns });
  }
  return out;
}
