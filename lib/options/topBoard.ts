/**
 * Daily Top-10 board: keeps the 10 strongest opportunities of the trading day.
 * A newcomer enters only when it beats the weakest entry by a margin, so the
 * list doesn't churn on noise. One idea per stock+direction: a better strike
 * of the same idea upgrades the entry instead of taking a second slot.
 * Pure logic (no storage) — the store persists the returned state.
 */
import type { AnalystView, AnalystCheck, AnalystPlan, Verdict } from "./analyst";
import type { EntrySignal } from "./entrySignal";

export const TOP_N = 10;
export const MIN_CONVICTION_TO_ENTER = 55;
export const REPLACE_MARGIN = 5;
export const MAX_PER_UNDERLYING = 2;
/** Contracts above this price (per share; ×100 per contract) never enter the board. */
export const MAX_TOP_PREMIUM = 2;

export interface TopEntry {
  id: string;
  ideaKey: string;
  underlying: string;
  right: "call" | "put";
  strike: number;
  expiration: string;
  label: string;
  addedAt: number;
  updatedAt: number;
  entryMid: number | null;
  entryUnderlying: number | null;
  convictionAtAdd: number;
  conviction: number;
  peakConviction: number;
  lastMid: number | null;
  lastUnderlying: number | null;
  maxMid: number | null;
  minMid: number | null;
  verdict: Verdict;
  thesis: string;
  checks: AnalystCheck[];
  whyThis: string[];
  risks: string[];
  plan: AnalystPlan | null;
  delta: number | null;
  iv: number | null;
  buyShare: number | null;
  buyShareEstimated: boolean;
  /** Earlier contracts of the same idea this entry replaced (upgrades). */
  upgradedFrom: string[];
  dte: number;
  bid: number | null;
  ask: number | null;
  earningsInDays: number | null;
  openInterest?: number | null;
  dayVolume?: number | null;
  learned?: { adjust: number; reasons: string[] } | null;
  oiVerdict?: string | null;
  adjust?: import("./analyst").ConvictionAdjust | null;
  /** Latest entry signal (when to enter / at what price). */
  signal?: EntrySignal | null;
  /** First time the entry signal said GO, and the ask then. */
  goAt?: number | null;
  goAsk?: number | null;
  maxMidSinceGo?: number | null;
}

export interface RemovedEntry { entry: TopEntry; removedAt: number; reason: string; replacedBy: string | null }
export interface ArchivedDay { date: string; entries: Array<Pick<TopEntry, "label" | "convictionAtAdd" | "peakConviction" | "entryMid" | "lastMid" | "maxMid" | "verdict" | "addedAt">> }

export interface TopBoardState {
  date: string;
  entries: TopEntry[];
  removed: RemovedEntry[];
  archive: ArchivedDay[];
}

export type BoardEvent =
  | { type: "added"; entry: TopEntry }
  | { type: "replaced"; entry: TopEntry; out: TopEntry }
  | { type: "upgraded"; entry: TopEntry; from: string };

export function gainSinceGoPct(e: Pick<TopEntry, "goAsk" | "lastMid">): number | null {
  return e.goAsk && e.lastMid !== null ? (e.lastMid / e.goAsk - 1) * 100 : null;
}

export const emptyBoard = (date: string): TopBoardState => ({ date, entries: [], removed: [], archive: [] });

export interface BoardOptions {
  /** How many ideas the board keeps (10–50). */
  topN: number;
  /** Max contract price per share (×100 per contract). */
  maxPremium: number;
}
export const DEFAULT_BOARD_OPTIONS: BoardOptions = { topN: 50, maxPremium: MAX_TOP_PREMIUM };

/** Small boards: one idea per stock+direction. Large boards: one per stock+direction+expiration. */
/**
 * v4.25: one idea = one stock + one direction, on every board size. Before, boards larger than 10
 * keyed ideas by expiration too, so SPY/QQQ — with a new expiration every day — got a separate
 * "idea" per expiration (up to 6 slots), while single stocks with weekly expirations got one or two.
 * The board filled up with SPY. The expiration is now just the contract choice inside the idea.
 */
const ideaKeyFor = (_topN: number) => (v: { underlying: string; right: string; expiration: string }) => `${v.underlying}|${v.right}`;
/** Max entries per stock: one call idea + one put idea, whatever the board size. */
export const perUnderlyingCap = (_topN: number) => MAX_PER_UNDERLYING;

/** Effective strength used for ranking: an AVOID verdict halves it so it gets replaced first. */
export const effective = (e: Pick<TopEntry, "conviction" | "verdict">) => (e.verdict === "AVOID" ? e.conviction * 0.5 : e.conviction);

export function changePct(e: Pick<TopEntry, "entryMid" | "lastMid">): number | null {
  return e.entryMid && e.lastMid !== null ? (e.lastMid / e.entryMid - 1) * 100 : null;
}
export function maxGainPct(e: Pick<TopEntry, "entryMid" | "maxMid">): number | null {
  return e.entryMid && e.maxMid !== null ? (e.maxMid / e.entryMid - 1) * 100 : null;
}

function fromView(v: AnalystView, now: number, ideaKey: (v: AnalystView) => string): TopEntry {
  return {
    id: v.contractId, ideaKey: ideaKey(v), underlying: v.underlying, right: v.right, strike: v.strike, expiration: v.expiration, label: v.label,
    addedAt: now, updatedAt: now, entryMid: v.mid, entryUnderlying: v.underlyingPrice, convictionAtAdd: v.conviction, conviction: v.conviction,
    peakConviction: v.conviction, lastMid: v.mid, lastUnderlying: v.underlyingPrice, maxMid: v.mid, minMid: v.mid, verdict: v.verdict,
    thesis: v.thesis, checks: v.checks, whyThis: v.whyThis, risks: v.risks, plan: v.plan, delta: v.delta, iv: v.iv,
    buyShare: v.buyShare, buyShareEstimated: v.buyShareEstimated, upgradedFrom: [],
    dte: v.dte, bid: v.bid, ask: v.ask, earningsInDays: v.earningsInDays, openInterest: v.openInterest, dayVolume: v.dayVolume, learned: v.learned ?? null, oiVerdict: v.oiVerdict ?? null, adjust: v.adjust ?? null, signal: null, goAt: null, goAsk: null, maxMidSinceGo: null,
  };
}

function refresh(e: TopEntry, v: AnalystView, now: number): TopEntry {
  const mid = v.mid ?? e.lastMid;
  return {
    ...e, updatedAt: now, conviction: v.conviction, peakConviction: Math.max(e.peakConviction, v.conviction), verdict: v.verdict,
    lastMid: mid, lastUnderlying: v.underlyingPrice ?? e.lastUnderlying,
    maxMid: mid !== null ? Math.max(e.maxMid ?? mid, mid) : e.maxMid, minMid: mid !== null ? Math.min(e.minMid ?? mid, mid) : e.minMid,
    thesis: v.thesis, checks: v.checks, whyThis: v.whyThis.length ? v.whyThis : e.whyThis, risks: v.risks, plan: e.plan ?? v.plan,
    delta: v.delta, iv: v.iv, buyShare: v.buyShare, buyShareEstimated: v.buyShareEstimated,
    dte: v.dte, bid: v.bid, ask: v.ask, earningsInDays: v.earningsInDays, openInterest: v.openInterest, dayVolume: v.dayVolume, learned: v.learned ?? e.learned ?? null, oiVerdict: v.oiVerdict ?? e.oiVerdict ?? null, adjust: v.adjust ?? e.adjust ?? null,
    maxMidSinceGo: e.goAt && mid !== null ? Math.max(e.maxMidSinceGo ?? mid, mid) : e.maxMidSinceGo ?? null,
  };
}

function archiveDay(s: TopBoardState): ArchivedDay {
  return { date: s.date, entries: s.entries.map((e) => ({ label: e.label, convictionAtAdd: e.convictionAtAdd, peakConviction: e.peakConviction, entryMid: e.entryMid, lastMid: e.lastMid, maxMid: e.maxMid, verdict: e.verdict, addedAt: e.addedAt })) };
}

/**
 * Feed the latest analyses (any order). Returns the new state and what changed.
 */
export function updateTopBoard(prev: TopBoardState, views: AnalystView[], now: number, date: string, options: Partial<BoardOptions> = {}): { state: TopBoardState; events: BoardEvent[] } {
  const o = { ...DEFAULT_BOARD_OPTIONS, ...options };
  const topN = Math.max(5, Math.min(100, Math.round(o.topN)));
  const ideaKey = ideaKeyFor(topN);
  const cap = perUnderlyingCap(topN);
  let s: TopBoardState = prev;
  if (s.date !== date) {
    const archive = s.entries.length ? [archiveDay(s), ...s.archive].slice(0, 10) : s.archive;
    s = { date, entries: [], removed: [], archive };
  }
  const byId = new Map(views.map((v) => [v.contractId, v]));
  let entries = s.entries.map((e) => (byId.has(e.id) ? refresh(e, byId.get(e.id)!, now) : e));
  const removed = [...s.removed];
  const events: BoardEvent[] = [];

  // Best candidate per idea (stock+direction), strongest first.
  const bestPerIdea = new Map<string, AnalystView>();
  for (const v of views) {
    if (v.verdict === "AVOID" || v.conviction < MIN_CONVICTION_TO_ENTER || v.mid === null) continue;
    if ((v.ask ?? v.mid) > o.maxPremium) continue; // budget cap per contract (×100)
    const k = ideaKey(v);
    const cur = bestPerIdea.get(k);
    if (!cur || v.conviction > cur.conviction) bestPerIdea.set(k, v);
  }
  const candidates = [...bestPerIdea.values()].sort((a, b) => b.conviction - a.conviction);

  for (const v of candidates) {
    if (entries.some((e) => e.id === v.contractId)) continue;
    const sameIdea = entries.find((e) => e.ideaKey === ideaKey(v));
    if (sameIdea) {
      // Upgrade within the same idea only when clearly better.
      if (v.conviction >= effective(sameIdea) + REPLACE_MARGIN) {
        const up = { ...fromView(v, now, ideaKey), addedAt: sameIdea.addedAt, upgradedFrom: [...sameIdea.upgradedFrom, sameIdea.label].slice(-5) };
        entries = entries.map((e) => (e.id === sameIdea.id ? up : e));
        removed.unshift({ entry: sameIdea, removedAt: now, reason: `ترقية لعقد أقوى لنفس الفكرة: ${v.label} (${v.conviction} مقابل ${Math.round(effective(sameIdea))})`, replacedBy: v.label });
        events.push({ type: "upgraded", entry: up, from: sameIdea.label });
      }
      continue;
    }
    const perUnderlying = entries.filter((e) => e.underlying === v.underlying).length;
    if (perUnderlying >= cap) continue;
    if (entries.length < topN) {
      const e = fromView(v, now, ideaKey);
      entries.push(e);
      events.push({ type: "added", entry: e });
      continue;
    }
    const weakest = entries.reduce((w, e) => (effective(e) < effective(w) ? e : w), entries[0]);
    if (v.conviction >= effective(weakest) + REPLACE_MARGIN) {
      const e = fromView(v, now, ideaKey);
      entries = entries.map((x) => (x.id === weakest.id ? e : x));
      const why = weakest.verdict === "AVOID" ? "تحولت إلى تجنّب" : `ضعفت إلى ${weakest.conviction}`;
      removed.unshift({ entry: weakest, removedAt: now, reason: `${why} — حلّت محلها ${v.label} بقوة ${v.conviction}`, replacedBy: v.label });
      events.push({ type: "replaced", entry: e, out: weakest });
    }
  }
  entries.sort((a, b) => effective(b) - effective(a));
  if (entries.length > topN) {
    for (const e of entries.slice(topN)) removed.unshift({ entry: e, removedAt: now, reason: `تقليص القائمة إلى ${topN}`, replacedBy: null });
    entries = entries.slice(0, topN);
  }
  return { state: { date: s.date, entries, removed: removed.slice(0, 100), archive: s.archive }, events };
}
