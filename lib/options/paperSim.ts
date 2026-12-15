import { US_MARKET_HOLIDAYS } from "./session";
/**
 * Paper simulation of every GO signal — the honest scorekeeper.
 * Fill at the ASK when the signal fires, exit at the BID (what you'd really
 * get): stop, target, or time exit (max 3 trading days / day before expiry).
 * Every trade keeps the features that produced it so the learning step can
 * tell which conditions actually pay.
 */
export type PaperStatus = "OPEN" | "WIN" | "LOSS" | "TIME";

export interface PaperFeatures {
  conviction: number;
  okCount: number;
  dayType: string;
  session: string;
  /** NY hour bucket of the entry, e.g. "09", "10", … */
  hour: string;
  right: "call" | "put";
  underlying: string;
  dteBucket: "0-2" | "3-7" | "8-21" | "22+";
  premiumBucket: "<0.5" | "0.5-1" | "1-2" | "2+";
  /** Analyst checks that passed (keys). */
  passed: string[];
  buyShareEstimated: boolean;
  oiConfirmed: boolean;
  /** Price vs zero gamma at entry: "neg" below, "pos" above, "na" unknown (v4.12). */
  gamma?: "neg" | "pos" | "na";
  /** Conviction before adjustments + each adjustment (oi / learned / gamma / regime), v4.19. */
  adj?: { base: number; oi: number; learned: number; gamma: number; regime: number } | null;
  /** Direction vs the market's day type at entry (v4.24): with the tape, against it, or no trend. */
  tape?: "with" | "against" | "neutral";
}

/** v4.24 A/B test: which kind of contract does best on the same signal? */
export type AbVariant = "hunter" | "atm" | "mid" | "cheap";
export const AB_BANDS: Record<Exclude<AbVariant, "hunter">, [number, number]> = { atm: [0.40, 0.60], mid: [0.25, 0.40], cheap: [0.08, 0.25] };
export const AB_LABEL: Record<AbVariant, string> = { hunter: "اختيار الكاشف", atm: "عند السعر Δ0.40–0.60", mid: "قريب Δ0.25–0.40", cheap: "رخيص بعيد Δ0.08–0.25" };

export interface PaperTrade {
  id: string;
  contractId: string;
  label: string;
  entryAt: number;
  entryDate: string;
  entry: number;
  stop: number;
  target: number;
  expiration: string;
  status: PaperStatus;
  exitAt: number | null;
  exit: number | null;
  /** Highest bid seen while open (best achievable exit). */
  maxBid: number;
  lastBid: number | null;
  /** Latest mid (for display; P&L uses the bid = what you'd actually get). */
  lastMid?: number | null;
  /** Lowest bid seen while open (worst drawdown). */
  minBid?: number | null;
  lastAt: number;
  features: PaperFeatures;
  /** "go" = entered on a GO signal · "board" = shadow of a board idea · "ab" = alternative contract for the same GO signal (v4.24). */
  source?: "go" | "board" | "ab";
  /** A/B group (= the GO trade id) and which contract kind this is. */
  ab?: { group: string; variant: AbVariant; delta: number | null };
  /** Contracts (v4.24 sizing). Returns are per contract; dollars use qty. */
  qty?: number;
  /** Compact bid path: [minutes since entry, bid]. Keeps recording after exit until shadowUntil. */
  path?: Array<[number, number]>;
  /** Keep following the contract after exit (for "what if" replays) until this time. */
  shadowUntil?: number;
  /** Reopened after an exit on a broken quote (v4.10 repair). */
  repaired?: boolean;
  /** Optional time stop in minutes (from tuning); default = 3 trading days. */
  maxHoldMin?: number | null;
}

export const SHADOW_MS = 4 * 86_400_000;
export const MAX_PATH_POINTS = 120;

/** Append a path point when time moved ≥ 2 min or the bid moved ≥ 3 %; thin the middle when full. */
export function appendPath(path: Array<[number, number]> | undefined, minutes: number, bid: number): Array<[number, number]> {
  const p = path ? [...path] : [];
  const last = p[p.length - 1];
  const b = Math.round(bid * 100) / 100, m = Math.round(minutes);
  if (last && m - last[0] < 2 && Math.abs(b - last[1]) < Math.max(0.01, last[1] * 0.03)) return p;
  if (last && last[0] === m) p[p.length - 1] = [m, b]; else p.push([m, b]);
  if (p.length > MAX_PATH_POINTS) {
    const keep: Array<[number, number]> = [p[0]];
    for (let i = 1; i < p.length - 1; i++) if (i % 2 === 0) keep.push(p[i]);
    keep.push(p[p.length - 1]);
    return keep;
  }
  return p;
}

export const MAX_HOLD_TRADING_DAYS = 3;

export const dteBucket = (d: number): PaperFeatures["dteBucket"] => (d <= 2 ? "0-2" : d <= 7 ? "3-7" : d <= 21 ? "8-21" : "22+");
export const premiumBucket = (p: number): PaperFeatures["premiumBucket"] => (p < 0.5 ? "<0.5" : p < 1 ? "0.5-1" : p < 2 ? "1-2" : "2+");

export function openPaperTrade(x: { contractId: string; label: string; ask: number; stop: number; target: number; expiration: string; now: number; date: string; features: PaperFeatures; source?: "go" | "board" | "ab"; maxHoldMin?: number | null; ab?: PaperTrade["ab"]; qty?: number }): PaperTrade {
  return {
    id: `${x.contractId}|${x.now}`, contractId: x.contractId, label: x.label, entryAt: x.now, entryDate: x.date,
    entry: x.ask, stop: x.stop, target: x.target, expiration: x.expiration, status: "OPEN",
    exitAt: null, exit: null, maxBid: 0, lastBid: null, lastAt: x.now, features: x.features,
    source: x.source ?? "go", path: [], shadowUntil: x.now + SHADOW_MS, maxHoldMin: x.maxHoldMin ?? null,
    ...(x.ab ? { ab: x.ab } : {}), qty: Math.max(1, Math.round(x.qty ?? 1)),
  };
}

/** Count NY trading days (Mon–Fri) strictly after `fromDate` up to and including `toDate` (YYYY-MM-DD). */
export function tradingDaysBetween(fromDate: string, toDate: string): number {
  let n = 0;
  const d = new Date(`${fromDate}T12:00:00Z`);
  const end = new Date(`${toDate}T12:00:00Z`).getTime();
  if (!Number.isFinite(d.getTime()) || !Number.isFinite(end)) return 0; // a bad date must never spin forever
  for (let guard = 0; guard < 4000; guard++) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getTime() > end) break;
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !US_MARKET_HOLIDAYS.has(d.toISOString().slice(0, 10))) n++;
  }
  return n;
}

/**
 * Advance an open trade with the latest bid. `today` is the NY date and
 * `nyMinute` the NY time; time exits happen at/after 15:50.
 */
/** Max (ask − bid) / mid for a quote to count as tradable. Regular hours vs. pre/post-market. */
export const MAX_SPREAD_RTH = 0.5;
export const MAX_SPREAD_EXT = 0.25;
const RTH_OPEN = 9 * 60 + 30;
const RTH_CLOSE = 16 * 60;

/**
 * A bid we would trust to fill at. Rejects zero bids and quotes whose spread is
 * absurd — typical at 07:30 (pre-market options open) and in the first seconds of
 * the regular open, when market makers pull bids. Those quotes used to stop out
 * trades at 0 while the mid was far higher.
 */
export function saneQuote(bid: number | null, mid: number | null, nyMinute: number): boolean {
  if (bid === null || !(bid > 0)) return false;
  if (mid === null || !(mid > 0)) return true; // no ask information: accept a positive bid
  const spread = (2 * (mid - bid)) / mid; // (ask − bid) / mid
  const rth = nyMinute >= RTH_OPEN && nyMinute < RTH_CLOSE;
  return spread <= (rth ? MAX_SPREAD_RTH : MAX_SPREAD_EXT);
}

/**
 * Was this exit taken on a broken quote? (bid 0, or bid far below the mid at the exit moment.)
 * Used once to repair trades closed by the old simulator.
 */
export function exitLooksBroken(t: PaperTrade): boolean {
  if (t.status === "OPEN" || t.exit === null) return false;
  if (t.status === "WIN") return false;
  if (t.exit <= 0) return true;
  const m = t.lastMid ?? null;
  return m !== null && m > 0 && (2 * (m - t.exit)) / m > MAX_SPREAD_RTH;
}

export function updatePaperTrade(t: PaperTrade, bid: number | null, now: number, today: string, nyMinute: number, mid: number | null = null): PaperTrade {
  const ok = saneQuote(bid, mid, nyMinute);
  if (t.status !== "OPEN") {
    // Closed: keep recording the path for counterfactual replays (shadow window).
    if (ok && t.shadowUntil && now <= t.shadowUntil) return { ...t, path: appendPath(t.path, (now - t.entryAt) / 60_000, bid!) };
    return t;
  }
  const next: PaperTrade = { ...t };
  if (ok) next.path = appendPath(t.path, (now - t.entryAt) / 60_000, bid!);
  if (mid !== null && mid > 0 && ok) next.lastMid = mid;
  if (ok && bid !== null) {
    next.lastBid = bid; next.lastAt = now; next.maxBid = Math.max(t.maxBid, bid); next.minBid = Math.min(t.minBid ?? bid, bid);
    if (bid >= t.target) return { ...next, status: "WIN", exit: t.target, exitAt: now };
    if (bid <= t.stop) return { ...next, status: "LOSS", exit: bid, exitAt: now };
  }
  const held = tradingDaysBetween(t.entryDate, today);
  const expiresToday = t.expiration <= today;
  // v4.20: no trustworthy bid seen yet (e.g. pre-market entry, illiquid contract). A time exit at
  // "0" would record a false −100% loss; keep waiting for a real quote unless the contract expires.
  const noQuoteYet = next.lastBid === null && !expiresToday;
  if (t.maxHoldMin && now - t.entryAt >= t.maxHoldMin * 60_000 && !noQuoteYet) {
    return { ...next, status: "TIME", exit: next.lastBid ?? 0, exitAt: now };
  }
  const lastDay = held >= MAX_HOLD_TRADING_DAYS - 1 || expiresToday || tradingDaysBetween(today, t.expiration) <= 1;
  if (lastDay && nyMinute >= 15 * 60 + 50 && !noQuoteYet) {
    const exit = next.lastBid ?? 0;
    return { ...next, status: "TIME", exit, exitAt: now };
  }
  return next;
}

export const returnPct = (t: PaperTrade): number | null => (t.exit !== null && t.entry > 0 ? (t.exit / t.entry - 1) * 100 : null);

export interface BucketStat { key: string; n: number; wins: number; winRate: number; avgReturn: number }
export interface PaperStats {
  closed: number; open: number; wins: number; winRate: number; avgReturn: number; profitFactor: number | null; expectancy: number;
  byHour: BucketStat[]; bySymbol: BucketStat[]; byConviction: BucketStat[]; byDayType: BucketStat[]; bySession: BucketStat[]; byRight: BucketStat[];
  /** v4.23: trades grouped into independent bets (same underlying + direction + entry day = one bet). */
  bets: BetStats;
}

export interface BetStats { n: number; wins: number; winRate: number; avgReturn: number }

/** One bet = same underlying, same direction (call/put), same entry day. */
export const betKey = (t: PaperTrade) => `${t.features?.underlying ?? "?"}|${t.features?.right ?? "?"}|${t.entryDate}`;

/** Win rate and average return counted per independent bet (each bet = average of its trades). */
export function betStats(closed: PaperTrade[]): BetStats {
  const m = new Map<string, number[]>();
  for (const t of closed) { const k = betKey(t); m.set(k, [...(m.get(k) ?? []), returnPct(t) ?? 0]); }
  const rets = [...m.values()].map((r) => r.reduce((a, b) => a + b, 0) / r.length);
  const wins = rets.filter((r) => r > 0).length;
  return { n: rets.length, wins, winRate: rets.length ? wins / rets.length : 0, avgReturn: rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0 };
}

const win = (t: PaperTrade) => (returnPct(t) ?? 0) > 0;

function bucket(trades: PaperTrade[], keyOf: (t: PaperTrade) => string): BucketStat[] {
  const m = new Map<string, PaperTrade[]>();
  for (const t of trades) { const k = keyOf(t); m.set(k, [...(m.get(k) ?? []), t]); }
  return [...m.entries()].map(([key, ts]) => {
    const wins = ts.filter(win).length;
    return { key, n: ts.length, wins, winRate: wins / ts.length, avgReturn: ts.reduce((s, t) => s + (returnPct(t) ?? 0), 0) / ts.length };
  }).sort((a, b) => b.n - a.n);
}

export const convictionBand = (c: number) => (c >= 80 ? "80+" : c >= 70 ? "70-79" : c >= 60 ? "60-69" : "<60");

export function paperStats(all: PaperTrade[]): PaperStats {
  const trades = all.filter((t) => (t.source ?? "go") === "go");
  const closed = trades.filter((t) => t.status !== "OPEN");
  const wins = closed.filter(win).length;
  const rets = closed.map((t) => returnPct(t) ?? 0);
  const gain = rets.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const loss = -rets.filter((r) => r < 0).reduce((a, b) => a + b, 0);
  return {
    closed: closed.length, open: trades.length - closed.length, wins,
    winRate: closed.length ? wins / closed.length : 0,
    avgReturn: closed.length ? rets.reduce((a, b) => a + b, 0) / closed.length : 0,
    profitFactor: loss > 0 ? gain / loss : gain > 0 ? null : null,
    expectancy: closed.length ? rets.reduce((a, b) => a + b, 0) / closed.length : 0,
    byHour: bucket(closed, (t) => t.features.hour).sort((a, b) => a.key.localeCompare(b.key)),
    bySymbol: bucket(closed, (t) => t.features.underlying),
    byConviction: bucket(closed, (t) => convictionBand(t.features.conviction)).sort((a, b) => b.key.localeCompare(a.key)),
    byDayType: bucket(closed, (t) => t.features.dayType),
    bySession: bucket(closed, (t) => t.features.session),
    byRight: bucket(closed, (t) => t.features.right),
    bets: betStats(closed),
  };
}

/** Live (unrealized) P&L if you sold at the bid now, % and $ per contract. */
export function livePnl(t: PaperTrade): { pct: number; dollars: number; progress: number } | null {
  if (t.lastBid === null || !(t.entry > 0)) return null;
  const pct = (t.lastBid / t.entry - 1) * 100;
  const dollars = Math.round((t.lastBid - t.entry) * 100 * (t.qty ?? 1));
  // −1 = at stop, 0 = at entry, +1 = at target
  const progress = t.lastBid >= t.entry ? (t.lastBid - t.entry) / Math.max(1e-9, t.target - t.entry) : -(t.entry - t.lastBid) / Math.max(1e-9, t.entry - t.stop);
  return { pct, dollars, progress: Math.max(-1, Math.min(1, progress)) };
}


/** Realised $ of a closed trade (qty contracts × 100 shares). */
export function closedDollars(t: PaperTrade): number {
  return t.exit === null ? 0 : Math.round((t.exit - t.entry) * 100 * (t.qty ?? 1));
}

/** "with" when the direction matches the market's trend day, "against" when it fights it. */
export function tapeOf(dayType: string | null | undefined, right: "call" | "put"): "with" | "against" | "neutral" {
  if (dayType === "TREND_UP") return right === "call" ? "with" : "against";
  if (dayType === "TREND_DOWN") return right === "put" ? "with" : "against";
  return "neutral";
}

/** A/B comparison: per variant, returns on the same GO signals (paired with the hunter's own contract). */
export interface AbRow { variant: AbVariant; n: number; winRate: number; avgReturn: number; vsHunter: number | null; pairs: number }
export function abStats(all: PaperTrade[]): AbRow[] {
  const closed = all.filter((t) => t.status !== "OPEN" && (t.source === "ab" || (t.source ?? "go") === "go") && t.ab);
  const byGroup = new Map<string, Map<AbVariant, number>>();
  for (const t of closed) {
    const g = byGroup.get(t.ab!.group) ?? new Map<AbVariant, number>();
    g.set(t.ab!.variant, returnPct(t) ?? 0);
    byGroup.set(t.ab!.group, g);
  }
  const variants: AbVariant[] = ["hunter", "atm", "mid", "cheap"];
  return variants.map((v) => {
    const rs: number[] = [], diffs: number[] = [];
    for (const g of byGroup.values()) {
      const r = g.get(v);
      if (r === undefined) continue;
      rs.push(r);
      const h = g.get("hunter");
      if (v !== "hunter" && h !== undefined) diffs.push(r - h);
    }
    return { variant: v, n: rs.length, winRate: rs.length ? rs.filter((r) => r > 0).length / rs.length : 0,
      avgReturn: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0,
      vsHunter: diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null, pairs: diffs.length };
  });
}
