// ============================================================
// SIGNAL OUTCOMES — track calls, score engines, soft-weight later
// ============================================================

import type { ArbiterSource } from "@/lib/engine/waveArbiter";
import { wilsonLowerBound } from "@/lib/engine/winRateConfidence";

export type OutcomeSide = "buy" | "sell";

export interface TrackedSignal {
  id: string;
  symbol: string;
  side: OutcomeSide;
  source: ArbiterSource | string;
  entryPrice: number;
  entryAt: number;
  /** Evaluate after this many ms (default 20m). */
  horizonMs: number;
  /** Optional price target distance in % for early win. */
  targetPct: number;
  resolved?: boolean;
  result?: "win" | "loss" | "flat";
  exitPrice?: number;
  exitAt?: number;
  movePct?: number;
}

export interface EngineStats {
  source: string;
  tries: number;
  wins: number;
  losses: number;
  flats: number;
  /** 0.5–1.5 multiplier for voting weight. */
  weight: number;
  hitRate: number | null;
  /** 95% Wilson lower bound; more conservative than raw hit rate. */
  confidenceLower: number | null;
}

const STORAGE_KEY = "oft-signal-outcomes-v1";
const MAX_TRACKED = 200;

function loadAll(): TrackedSignal[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as TrackedSignal[];
  } catch {
    return [];
  }
}

function saveAll(rows: TrackedSignal[]) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows.slice(0, MAX_TRACKED)));
  } catch {
    /* ignore quota */
  }
}

export function listTrackedSignals(): TrackedSignal[] {
  return loadAll();
}

export function recordSignal(input: {
  symbol: string;
  side: OutcomeSide;
  source: string;
  entryPrice: number;
  now?: number;
  horizonMs?: number;
}): TrackedSignal | null {
  if (!Number.isFinite(input.entryPrice) || input.entryPrice <= 0) return null;
  const now = input.now ?? Date.now();
  const rows = loadAll();
  // de-dupe same symbol+side+source within 5 minutes
  const recent = rows.find(
    (r) =>
      !r.resolved &&
      r.symbol === input.symbol &&
      r.side === input.side &&
      r.source === input.source &&
      now - r.entryAt < 5 * 60_000,
  );
  if (recent) return recent;
  const row: TrackedSignal = {
    id: `${input.symbol}-${input.source}-${now}`,
    symbol: input.symbol,
    side: input.side,
    source: input.source,
    entryPrice: input.entryPrice,
    entryAt: now,
    horizonMs: input.horizonMs ?? 20 * 60_000,
    targetPct: 0.35,
    resolved: false,
  };
  rows.unshift(row);
  saveAll(rows);
  return row;
}

export function resolveOpenSignals(input: {
  symbol: string;
  price: number;
  now?: number;
}): TrackedSignal[] {
  if (!Number.isFinite(input.price) || input.price <= 0) return [];
  const now = input.now ?? Date.now();
  const rows = loadAll();
  let changed = false;
  for (const r of rows) {
    if (r.resolved || r.symbol !== input.symbol) continue;
    const movePct =
      r.side === "buy"
        ? ((input.price - r.entryPrice) / r.entryPrice) * 100
        : ((r.entryPrice - input.price) / r.entryPrice) * 100;
    const timedOut = now - r.entryAt >= r.horizonMs;
    const hit = movePct >= r.targetPct;
    const stop = movePct <= -r.targetPct;
    if (!timedOut && !hit && !stop) continue;
    r.resolved = true;
    r.exitPrice = input.price;
    r.exitAt = now;
    r.movePct = Math.round(movePct * 100) / 100;
    r.result = hit ? "win" : stop ? "loss" : Math.abs(movePct) < 0.12 ? "flat" : movePct > 0 ? "win" : "loss";
    changed = true;
  }
  if (changed) saveAll(rows);
  return rows.filter((r) => r.symbol === input.symbol);
}

export function engineStatsFromHistory(rows?: TrackedSignal[]): EngineStats[] {
  const list = rows ?? loadAll();
  const map = new Map<string, EngineStats>();
  for (const r of list) {
    if (!r.resolved || !r.result) continue;
    const cur =
      map.get(r.source) ??
      ({
        source: r.source,
        tries: 0,
        wins: 0,
        losses: 0,
        flats: 0,
        weight: 1,
        hitRate: null,
        confidenceLower: null,
      } satisfies EngineStats);
    cur.tries++;
    if (r.result === "win") cur.wins++;
    else if (r.result === "loss") cur.losses++;
    else cur.flats++;
    map.set(r.source, cur);
  }
  return [...map.values()].map((s) => {
    const decided = s.wins + s.losses;
    const hitRate = decided >= 5 ? s.wins / decided : null;
    const confidenceLower = decided >= 5 ? wilsonLowerBound(s.wins, decided) : null;
    let weight = 1;
    if (hitRate != null) {
      if (hitRate >= 0.62) weight = 1.35;
      else if (hitRate >= 0.55) weight = 1.15;
      else if (hitRate <= 0.38) weight = 0.55;
      else if (hitRate <= 0.45) weight = 0.75;
    }
    return { ...s, hitRate, confidenceLower, weight };
  });
}

export function weightForSource(source: string, stats?: EngineStats[]): number {
  const row = (stats ?? engineStatsFromHistory()).find((s) => s.source === source);
  return row?.weight ?? 1;
}

/** Soft suppress chronically losing sources. */
export function isSourceSuppressed(source: string, stats?: EngineStats[]): boolean {
  const row = (stats ?? engineStatsFromHistory()).find((s) => s.source === source);
  if (!row || row.tries < 8) return false;
  return (row.hitRate ?? 1) < 0.38;
}
