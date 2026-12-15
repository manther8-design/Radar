"use client";

/**
 * Client store for the Cheap Options Whale Hunter.
 *
 * Polls the server routes (keys never reach the browser): chain snapshots for
 * the watchlist and trade/quote prints for the top candidates. If the server
 * has no options provider configured the store reports NO LIVE DATA and shows
 * nothing — it never substitutes generated data.
 */
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { OptionsHunterEngine, type HunterSnapshot } from "@/lib/options/hunterEngine";
import { OptionsAlertEngine, type OptionsAlert } from "@/lib/options/alertEngine";
import { ContractMemory, LocalStorageMemory } from "@/lib/options/contractMemory";
import { summarizeOutcomes, type OutcomeSummary } from "@/lib/options/historical";
import { marketContext, type IndexReading, type MarketContext } from "@/lib/options/integrated";
import type { HunterConfig, SensitivityMode } from "@/lib/options/scanner";
import type { OptionChainRow, OptionQuote, OptionTrade, OptionsFeedStatus, UnderlyingContext } from "@/lib/options/types";
import { getEquityFlowSnapshot } from "@/lib/store/equityFlowStore";
import type { UnderlyingFlowSummary } from "@/lib/marketdata/underlyingFlowBook";
import { buildDailyReport, nyTradingDate, type DailyReport } from "@/lib/options/dailyReport";
import type { NewsCatalystReport } from "@/lib/engine/v4/newsCatalyst";
import type { MtfConfluenceReport } from "@/lib/engine/v4/mtfConfluence";
import { sectorForSymbol, type MarketContextReport } from "@/lib/engine/v4/marketContext";
import { notify, playChime } from "@/lib/alerts/delivery";
import { analyzeAll } from "@/lib/options/analyst";
import { useTopBoardStore } from "@/lib/store/topBoardStore";
import { evaluateEntry, tapeFromBars, type EntrySignal, type UnderlyingTape } from "@/lib/options/entrySignal";
import { computeDayType, readIndex, regimeAdjust, INDEX_SYMBOLS, type DayType } from "@/lib/options/marketRegime";
import { optionsSession, sessionStartMinute, isTradingDayNy, closeMinuteOn, nyDateOf, type OptionsSession } from "@/lib/options/session";
import { useLearnStore } from "@/lib/store/learnStore";
import { learnedAdjustment, learnedBlock, type CandidateFeatures } from "@/lib/options/learning";
import { exitParamsFor } from "@/lib/options/tuning";
import { diversify, DEFAULT_DIVERSIFY } from "@/lib/options/portfolio";
import { dteBucket, premiumBucket, tapeOf as tapeVsMarket, AB_BANDS, betStats, betKey, closedDollars, type PaperFeatures, type PaperTrade, type AbVariant } from "@/lib/options/paperSim";
import { riskToday, riskGate, qtyFor } from "@/lib/options/risk";
import type { TopEntry } from "@/lib/options/topBoard";
import { parseOcc } from "@/lib/options/occ";
import { parseYahooChart } from "@/lib/engine/watchSnapshot";
import { gexNotes, gexAdjust, gammaZone, FLIP_HYSTERESIS, type GexLevels } from "@/lib/options/gex";
import { eventBlockAt } from "@/lib/options/catalysts";
import { PREMARKET_UNIVERSE, rankPremarket, type PremarketInput, type PremarketPick } from "@/lib/options/premarket";

/** Max underlyings the options hunter scans (each costs one chain request per cycle). */
export const MAX_HUNTER_SYMBOLS = 25;

export type HunterSortKey = "early" | "whale" | "acceleration" | "explosion" | "quality" | "premiumFlow" | "dataConfidence" | "lowestPremium" | "relativeVolume" | "largeTrades" | "volume" | "openInterest" | "volOi" | "conviction";

export interface HunterFilters {
  symbol: string;
  right: "all" | "call" | "put";
  minWhale: number;
  minEarly: number;
  minQuality: number;
  maxSpreadPct: number;
  excludeTrap: boolean;
  requireConfirmation: boolean;
  onlyEligible: boolean;
}

export type FeedState = "idle" | "starting" | "live" | "delayed" | "no-live-data" | "error";

interface OptionsHunterState {
  running: boolean;
  feedState: FeedState;
  feedMessage: string | null;
  testMode: boolean;
  provider: string | null;
  tradeLevelAvailable: boolean | null;
  watchlist: string[];
  mode: SensitivityMode;
  premiumMin: number;
  premiumMax: number;
  dteMin: number;
  dteMax: number;
  sortKey: HunterSortKey;
  filters: HunterFilters;
  snapshot: HunterSnapshot | null;
  alerts: OptionsAlert[];
  market: MarketContext | null;
  /** Whole-market day type (trend down / up / chop) from SPY·QQQ·IWM + breadth. */
  dayType: DayType | null;
  /** Current options session (PRE / RTH / …). */
  session: OptionsSession;
  /** Approximate dealer-gamma levels per underlying (ThetaData). */
  gex: Record<string, GexLevels>;
  /** Pre-market scanner result (04:00–09:30 ET). */
  premarket: { picks: PremarketPick[]; at: number; date: string } | null;
  /** Today's strongest pre-market movers scanned in addition to the watchlist (v4.21). */
  scanExtras: string[];
  scanPremarket: () => Promise<void>;
  /** Recompute GEX levels for SPY, QQQ, the watchlist head and the board's stocks. */
  refreshGexNow: () => Promise<void>;
  gexStatus: string | null;
  /** Server-side live equity flow per watchlist symbol (null = no prints yet). */
  underlyingFlows: Record<string, UnderlyingFlowSummary | null>;
  telegram: { configured: boolean; tokenSet: boolean; lastError: string | null; sent: number };
  checkTelegram: () => Promise<void>;
  testTelegram: () => Promise<string>;
  buildReport: (date?: string) => DailyReport;
  sendReport: (date?: string) => Promise<string>;
  outcomes: OutcomeSummary | null;
  lastCycleAt: number | null;
  soundOn: boolean;
  start: () => void;
  stop: () => void;
  setWatchlist: (symbols: string[]) => void;
  setMode: (mode: SensitivityMode) => void;
  setRange: (r: Partial<Pick<OptionsHunterState, "premiumMin" | "premiumMax" | "dteMin" | "dteMax">>) => void;
  setSort: (k: HunterSortKey) => void;
  setFilters: (f: Partial<HunterFilters>) => void;
  clearAlerts: () => void;
  toggleSound: () => void;
}

const DEFAULT_FILTERS: HunterFilters = { symbol: "", right: "all", minWhale: 0, minEarly: 0, minQuality: 0, maxSpreadPct: 100, excludeTrap: false, requireConfirmation: false, onlyEligible: false };
const CHAIN_INTERVAL_MS = 20_000;
const TRADES_INTERVAL_MS = 10_000;
const MARKET_INTERVAL_MS = 60_000;
const TRADE_CANDIDATES = 8;

// ── Module-level runtime (not serialized) ──
let engine: OptionsHunterEngine | null = null;
const alertsEngine = new OptionsAlertEngine();
let memory: ContractMemory | null = null;
let memoryIsTest: boolean | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Consecutive cycles where the options provider was down (exponential back-off). */
let errorStreak = 0;
/** Bumped on every watchlist change; a cycle that started on an older list stops ingesting. */
let watchGen = 0;
let cycleBusy = false;
/** Last side of each underlying versus its zero-gamma level (for crossing alerts). */
const gammaSide = new Map<string, { side: "above" | "below"; flip: number }>();

/** Latest raw quote per contract from chain polls (covers followed contracts outside the scan filters). */
const liveQuotes = new Map<string, { bid: number | null; mid: number | null; oi: number | null; volume: number | null; at: number }>();
const LIVE_QUOTE_TTL_MS = 10 * 60_000;
let lastChainAt = 0;
let lastMarketAt = 0;
let lastTradeSince = new Map<string, number>();
let serverFlows: Record<string, UnderlyingFlowSummary | null> = {};

// ── Context from the Radar 4.0 engines (news, earnings, MTF, sector) — refreshed slowly ──
type Ctx = { news?: { at: number; r: NewsCatalystReport | null }; earn?: { at: number; t: number | null }; mtf?: { at: number; r: MtfConfluenceReport | null } };
const symCtx = new Map<string, Ctx>();
let marketCtx: { at: number; r: MarketContextReport | null } = { at: 0, r: null };
const NEWS_TTL = 15 * 60_000, EARN_TTL = 6 * 3600_000, MTF_TTL = 5 * 60_000, MKT_TTL = 5 * 60_000;

async function refreshSymbolContext(symbol: string): Promise<void> {
  const c = symCtx.get(symbol) ?? {};
  const now = Date.now();
  try {
    if (!c.news || now - c.news.at > NEWS_TTL) {
      const { status, body } = await getJson(`/api/news/${encodeURIComponent(symbol)}`);
      c.news = { at: now, r: status === 200 ? (body as unknown as NewsCatalystReport) : null };
    }
    if (!c.earn || now - c.earn.at > EARN_TTL) {
      const { status, body } = await getJson(`/api/earnings/${encodeURIComponent(symbol)}`);
      c.earn = { at: now, t: status === 200 && typeof body.earningsAt === "number" ? body.earningsAt : null };
    }
    if (!c.mtf || now - c.mtf.at > MTF_TTL) {
      const { status, body } = await getJson(`/api/mtf/${encodeURIComponent(symbol)}`);
      c.mtf = { at: now, r: status === 200 && Array.isArray((body as { frames?: unknown }).frames) ? (body as unknown as MtfConfluenceReport) : null };
    }
  } catch { /* keep last known */ }
  symCtx.set(symbol, c);
}

async function refreshMarketContext(): Promise<void> {
  if (Date.now() - marketCtx.at < MKT_TTL) return;
  try {
    const { status, body } = await getJson("/api/market-context");
    marketCtx = { at: Date.now(), r: status === 200 ? (body as unknown as MarketContextReport) : null };
  } catch { marketCtx = { at: Date.now(), r: null }; }
}

function contextExtras(symbol: string, stockChangePct: number | null): Pick<UnderlyingContext, "earningsAt" | "catalyst" | "mtf" | "sector"> {
  const c = symCtx.get(symbol);
  const news = c?.news?.r;
  const latest = news?.items?.length ? [...news.items].sort((a, b) => a.ageHours - b.ageHours)[0] : null;
  const mtf = c?.mtf?.r;
  const sec = sectorForSymbol(symbol);
  const secSnap = marketCtx.r?.sectors?.[sec.etf] ?? marketCtx.r?.indices?.[sec.etf] ?? null;
  const secChg = secSnap?.changePct ?? null;
  return {
    earningsAt: c?.earn?.t ?? null,
    catalyst: news ? { recent: news.recentCatalystFound, tone: news.dominantTone, ageHours: latest?.ageHours ?? null, categoryAr: latest?.categoryAr ?? null, title: latest?.title ?? null } : null,
    mtf: mtf ? { bias: mtf.dominantBias, alignmentScore: mtf.alignmentScore, bullish: mtf.bullishCount, bearish: mtf.bearishCount, total: mtf.totalFrames } : null,
    sector: { etf: sec.etf, nameAr: sec.ar, sectorChangePct: secChg, rsVsSector: stockChangePct !== null && secChg !== null && sec.etf !== symbol ? stockChangePct - secChg : null },
  };
}

async function postJson(url: string, data: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  let body: Record<string, unknown> = {};
  try { body = (await res.json()) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, body };
}

/** Minutes since midnight New York for `ms`. */
function sameNyDay(a: number, b: number): boolean {
  const f = (x: number) => new Date(x).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return f(a) === f(b);
}

function nyMinutes(ms: number): number {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hour12: false, weekday: "short" }).formatToParts(new Date(ms));
  const wd = p.find((x) => x.type === "weekday")?.value;
  if (wd === "Sat" || wd === "Sun") return -1;
  return (Number(p.find((x) => x.type === "hour")?.value) % 24) * 60 + Number(p.find((x) => x.type === "minute")?.value);
}

function reportSentKey(date: string, test: boolean) { return `sof.reportSent.${date}.${test ? "test" : "real"}`; }

async function refreshServerFlows(symbols: string[]): Promise<void> {
  if (!symbols.length) return;
  try {
    const { status, body } = await getJson(`/api/equities/flow?symbols=${encodeURIComponent(symbols.join(","))}`);
    if (status === 200 && body.flows && typeof body.flows === "object") serverFlows = body.flows as Record<string, UnderlyingFlowSummary | null>;
  } catch { /* flows stay as last known */ }
}

const yahooCtx = new Map<string, { price: number | null; changePct: number | null; high: number | null; low: number | null; at: number; prevClose?: number | null; bars?: Array<{ t: number; h: number; l: number; c: number; v: number }> }>();

function getEngine(s: OptionsHunterState): OptionsHunterEngine {
  const cfg: Partial<HunterConfig> = { mode: s.mode, premiumMin: s.premiumMin, premiumMax: s.premiumMax, dteMin: s.dteMin, dteMax: s.dteMax };
  if (!engine) engine = new OptionsHunterEngine(cfg);
  else engine.setConfig(cfg);
  return engine;
}

/** TEST-feed opportunities are stored separately so they never pollute real statistics. */
function getMemory(test = false): ContractMemory {
  if (!memory || memoryIsTest !== test) {
    memory?.flush();
    memory = new ContractMemory(new LocalStorageMemory(test ? "sof.contractMemory.test.v1" : "sof.contractMemory.v1"));
    memoryIsTest = test;
  }
  return memory;
}

async function getJson(url: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, { cache: "no-store" });
  let body: Record<string, unknown> = {};
  try { body = (await res.json()) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, body };
}

async function refreshYahoo(symbol: string): Promise<void> {
  // Delayed context only (price change, intraday high/low). Never used as option data.
  try {
    const { status, body } = await getJson(`/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`);
    if (status !== 200) return;
    const r = (body.chart as { result?: Array<{ meta?: { regularMarketPrice?: number; chartPreviousClose?: number }; timestamp?: number[]; indicators?: { quote?: Array<{ high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }> } }> })?.result?.[0];
    const qq = r?.indicators?.quote?.[0];
    const bars = (r?.timestamp ?? []).map((ts, i) => ({ t: ts * 1000, h: qq?.high?.[i] ?? NaN, l: qq?.low?.[i] ?? NaN, c: qq?.close?.[i] ?? NaN, v: qq?.volume?.[i] ?? 0 }))
      .filter((b) => Number.isFinite(b.h) && Number.isFinite(b.l) && Number.isFinite(b.c));
    const price = r?.meta?.regularMarketPrice ?? null;
    const prev = r?.meta?.chartPreviousClose ?? null;
    const highs = (r?.indicators?.quote?.[0]?.high ?? []).slice(0, -1).filter((x): x is number => typeof x === "number");
    const lows = (r?.indicators?.quote?.[0]?.low ?? []).slice(0, -1).filter((x): x is number => typeof x === "number");
    yahooCtx.set(symbol, {
      price, changePct: price && prev ? (price / prev - 1) * 100 : null,
      high: highs.length ? Math.max(...highs) : null, low: lows.length ? Math.min(...lows) : null, at: Date.now(), bars, prevClose: prev,
    });
  } catch { /* context stays unknown */ }
}

function underlyingContext(symbol: string, chainPrice: number | null): UnderlyingContext {
  const y = yahooCtx.get(symbol);
  const eq = getEquityFlowSnapshot(symbol);
  const liveFlow = eq && eq.dataMode === "live" && Date.now() - eq.timestamp < 120_000 ? eq : undefined;
  // Server-side flow covers every watchlist symbol, not just the one open on the chart.
  const sf = serverFlows[symbol];
  const serverFlow = !liveFlow && sf && sf.dataMode === "live" && Date.now() - sf.timestamp < 180_000 && sf.trades60 > 0 ? sf : undefined;
  return {
    symbol, timestamp: Date.now(),
    price: liveFlow?.lastPrice || serverFlow?.lastPrice || chainPrice || y?.price || null,
    changePct: y?.changePct ?? null,
    relativeVolume: liveFlow?.volumeMultiple ?? serverFlow?.volumeMultiple ?? 0,
    flow: serverFlow ? {
      imbalance60: serverFlow.imbalance60, imbalance300: serverFlow.imbalance300, deltaVelocity: serverFlow.deltaVelocity,
      volumeMultiple: serverFlow.volumeMultiple, accumulation: serverFlow.accumulation, distribution: serverFlow.distribution,
      absorptionSide: serverFlow.absorptionSide, largeBuys: serverFlow.largeBuys, largeSells: serverFlow.largeSells, dataConfidence: serverFlow.dataConfidence,
    } : liveFlow ? {
      imbalance60: liveFlow.windows[60]?.imbalance ?? 0, imbalance300: liveFlow.windows[300]?.imbalance ?? 0,
      deltaVelocity: liveFlow.deltaVelocity, volumeMultiple: liveFlow.volumeMultiple,
      accumulation: liveFlow.pressure.accumulation.state, distribution: liveFlow.pressure.distribution.state,
      absorptionSide: liveFlow.absorptionSide, largeBuys: liveFlow.largeCluster.buyCount, largeSells: liveFlow.largeCluster.sellCount,
      dataConfidence: liveFlow.dataConfidence.score,
    } : undefined,
    resistance: y?.high ?? null, support: y?.low ?? null,
    ...contextExtras(symbol, y?.changePct ?? null),
  };
}

let gexBusy = false;
let lastGexAt = 0;
let premarketBusy = false;
let lastPremarketAt = 0;
let premarketTelegramDate = "";
const earningsCache = new Map<string, { date: string; at: number | null }>();

async function refreshGexDetailed(symbols: string[]): Promise<{ gex: Record<string, GexLevels>; error: string | null }> {
  const out: Record<string, GexLevels> = {};
  let error: string | null = null;
  for (const sym of symbols) {
    try {
      const { status, body } = await getJson(`/api/options/gex/${encodeURIComponent(sym)}`);
      if (status === 200 && body.gex) out[sym] = body.gex as GexLevels;
      else if (!error) error = String(body.message ?? `HTTP ${status}`);
      if (status === 501) break;
    } catch (e) { if (!error) error = (e as Error).message; }
  }
  return { gex: out, error: Object.keys(out).length ? null : error };
}

async function earningsAtFor(sym: string, today: string): Promise<number | null> {
  const c = earningsCache.get(sym);
  if (c && c.date === today) return c.at;
  try {
    const { body } = await getJson(`/api/earnings/${encodeURIComponent(sym)}`);
    const at = typeof body.earningsAt === "number" ? body.earningsAt : null;
    earningsCache.set(sym, { date: today, at });
    return at;
  } catch { return null; }
}

/**
 * v4.24 A/B test of contract choice: when a GO trade opens, the same signal is also paper-traded on
 * contracts of the same expiration and direction picked by delta — at the money, near, and cheap
 * far — with the same stop/target ratios. Over weeks this answers, from live data, which kind of
 * contract actually pays. These "ab" trades never feed the learning model or the GO statistics.
 */
async function openAbShadows(go: PaperTrade, e: TopEntry, features: PaperFeatures): Promise<void> {
  try {
    const dte = Math.max(0, Math.round((Date.parse(`${e.expiration}T21:00:00Z`) - Date.now()) / 86_400_000));
    const q = new URLSearchParams({ dteMin: String(Math.max(0, dte - 1)), dteMax: String(dte + 1), pmin: "0.05", pmax: "100" });
    const { status, body } = await getJson(`/api/options/chain/${encodeURIComponent(e.underlying)}?${q}`);
    if (status !== 200) return;
    const rows = ((body.rows as OptionChainRow[]) ?? []).filter((r) => r.contract.expiration === e.expiration && r.contract.right === e.right && r.contract.id !== e.id);
    const ls = useLearnStore.getState();
    ls.tagAb(go.id, { group: go.id, variant: "hunter", delta: e.delta ?? null });
    const stopFrac = 1 - go.stop / go.entry, targetMult = go.target / go.entry;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    for (const [variant, [lo, hi]] of Object.entries(AB_BANDS) as Array<[Exclude<AbVariant, "hunter">, [number, number]]>) {
      const mid = (lo + hi) / 2;
      const cands = rows.filter((r) => {
        const d = Math.abs(r.greeks?.delta ?? NaN), b = r.quote?.bid ?? 0, a = r.quote?.ask ?? 0;
        return d >= lo && d < hi && b > 0 && a >= b && (a - b) / ((a + b) / 2) <= 0.25;
      });
      if (!cands.length) continue;
      const best = cands.sort((x, y) => Math.abs(Math.abs(x.greeks.delta!) - mid) - Math.abs(Math.abs(y.greeks.delta!) - mid))[0];
      const ask = best.quote!.ask;
      ls.openTrade({
        contractId: best.contract.id, label: `${e.underlying} ${best.contract.expiration} ${best.contract.strike} ${e.right === "call" ? "C" : "P"}`,
        ask, stop: r2(ask * (1 - stopFrac)), target: r2(ask * targetMult), expiration: e.expiration, now: Date.now(), date: go.entryDate,
        features: { ...features, premiumBucket: premiumBucket(ask) }, source: "ab", maxHoldMin: go.maxHoldMin ?? null,
        ab: { group: go.id, variant, delta: best.greeks.delta },
      });
    }
  } catch { /* A/B is best-effort: never disturb the hunter */ }
}

/**
 * One scanner per browser (v4.20). Two /options tabs running at once would open every paper trade
 * twice, send every Telegram alert twice and overwrite each other's saved trades. The running tab
 * keeps a heartbeat in localStorage; another tab refuses to start while it is fresh.
 */
const RUNNER_KEY = "sof-hunter-runner";
const RUNNER_STALE_MS = 45_000;
const TAB_ID = Math.random().toString(36).slice(2, 10);
function otherRunner(now = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(RUNNER_KEY);
    if (!raw) return false;
    const r = JSON.parse(raw) as { id?: string; at?: number };
    return !!r.id && r.id !== TAB_ID && now - (r.at ?? 0) < RUNNER_STALE_MS;
  } catch { return false; }
}
function beatRunner(): void {
  try { localStorage.setItem(RUNNER_KEY, JSON.stringify({ id: TAB_ID, at: Date.now() })); } catch { /* storage unavailable */ }
}
function releaseRunner(): void {
  try {
    const raw = localStorage.getItem(RUNNER_KEY);
    if (raw && (JSON.parse(raw) as { id?: string }).id === TAB_ID) localStorage.removeItem(RUNNER_KEY);
  } catch { /* ignore */ }
}
if (typeof window !== "undefined") window.addEventListener("pagehide", releaseRunner);

/**
 * v4.21: the pre-market scan ranks ~30 names, but only the watchlist was hunted, so a strong
 * mover (e.g. AVGO gapping up) never got its contracts scanned. Today's top movers are now
 * added to the chain scan for the day — not to the saved watchlist.
 */
export const PREMARKET_EXTRA_MAX = 3;
export const PREMARKET_EXTRA_MIN_SCORE = 35;
export function premarketExtras(watchlist: string[], pm: { picks: PremarketPick[]; date: string } | null, today: string): string[] {
  if (!pm || pm.date !== today) return [];
  return pm.picks
    .filter((p) => p.score >= PREMARKET_EXTRA_MIN_SCORE && p.direction !== "FLAT" && !watchlist.includes(p.symbol))
    .slice(0, PREMARKET_EXTRA_MAX)
    .map((p) => p.symbol);
}

export const useOptionsHunterStore = create<OptionsHunterState>()(
  persist(
    (set, get) => {
      const cycle = async () => {
        const s = get();
        if (!s.running) return;
        if (otherRunner()) {
          if (timer) clearTimeout(timer);
          timer = null;
          set({ running: false, feedState: "idle", feedMessage: "الماسح يعمل في تبويب آخر — أُوقف هنا لتجنّب تكرار الصفقات والتنبيهات" });
          return;
        }
        beatRunner();
        if (cycleBusy) { schedule(500); return; }
        cycleBusy = true;
        const gen = watchGen;
        try { await cycleInner(s, gen); } finally { cycleBusy = false; }
      };
      const cycleInner = async (s: OptionsHunterState, gen: number) => {
        const eng = getEngine(s);
        const now = Date.now();
        const extras = premarketExtras(s.watchlist, s.premarket, nyTradingDate(now));
        const scanList = [...s.watchlist, ...extras];
        if (extras.join() !== get().scanExtras.join()) set({ scanExtras: extras });
        try {
          // 1) Chain snapshots (all watchlist underlyings).
          // Free plans allow ~200 requests/min: scale the chain cadence with the watchlist size.
          const chainEvery = Math.max(CHAIN_INTERVAL_MS, scanList.length * (get().testMode ? 5_000 : 2_000));
          if (now - lastChainAt >= chainEvery) {
            lastChainAt = now;
            let anyLive = false, anyDelayed = false, noData = false, providerDown = false, errorMsg: string | null = null;
            await refreshServerFlows(scanList);
            await refreshMarketContext();
            set({ underlyingFlows: { ...serverFlows } });
            let hasTrades = false, hasQuotes = false, hasGreeks = false, latency: number | null = null, testMode = false, provider: string | null = null;
            for (const u of scanList) {
              if (gen !== watchGen) { schedule(100); return; } // watchlist changed mid-cycle: restart with the new list
              const q = new URLSearchParams({ dteMin: String(s.dteMin), dteMax: String(s.dteMax), pmin: String(s.premiumMin), pmax: String(s.premiumMax) });
              // Followed contracts keep updating even after their price leaves the scan range:
              // the board's ideas + this stock's 40 strongest tracked rows.
              const strongest = (get().snapshot?.rows ?? []).filter((r) => r.contract.underlying === u).sort((a, b) => b.early.score - a.early.score).slice(0, 40).map((r) => r.contract.id);
              const learnIds = useLearnStore.getState().followIds().filter((id) => parseOcc(id)?.underlying === u);
              const keepIds = [...new Set([...learnIds, ...useTopBoardStore.getState().board.entries.filter((e) => e.underlying === u).map((e) => e.id), ...strongest])].slice(0, 190);
              if (keepIds.length) q.set("keep", keepIds.join(","));
              const { status, body } = await getJson(`/api/options/chain/${encodeURIComponent(u)}?${q}`);
              if (status === 503 || body.status === "NO_LIVE_DATA") { noData = true; errorMsg = String(body.message ?? "NO LIVE DATA"); break; }
              if (status !== 200) {
                errorMsg = String(body.message ?? `HTTP ${status}`);
                if (typeof body.provider === "string") provider = body.provider;
                // Provider down/unreachable: the other symbols would fail the same way.
                if (status === 502 || status === 504 || body.kind === "upstream" || body.kind === "timeout") { providerDown = true; break; }
                continue;
              }
              const rows = (body.rows as OptionChainRow[]) ?? [];
              if (body.mode === "delayed") anyDelayed = true; else if (rows.length) anyLive = true;
              hasTrades ||= body.hasTrades === true; hasQuotes ||= body.hasQuotes === true; hasGreeks ||= body.hasGreeks === true;
              latency = typeof body.latencyMs === "number" ? body.latencyMs : latency;
              testMode ||= body.testMode === true;
              provider = typeof body.provider === "string" ? body.provider : provider;
              if (!yahooCtx.has(u) || now - (yahooCtx.get(u)?.at ?? 0) > MARKET_INTERVAL_MS) await refreshYahoo(u);
              await refreshSymbolContext(u);
              eng.setUnderlying(underlyingContext(u, rows.find((r) => r.underlyingPrice)?.underlyingPrice ?? null));
              eng.ingestChain(rows, Date.now());
              // Raw quotes for followed contracts: the engine only tracks contracts inside the
              // scan filters, so paper trades and OI checks read from this cache instead.
              const qAt = Date.now();
              const keepSet = new Set(keepIds);
              for (const r of rows) {
                if (!keepSet.has(r.contract.id)) continue;
                const bid = r.quote?.bid ?? null, ask = r.quote?.ask ?? null;
                liveQuotes.set(r.contract.id, { bid, mid: bid !== null && ask !== null && ask > 0 ? (bid + ask) / 2 : null, oi: r.openInterest, volume: r.dayVolume, at: qAt });
              }
            }
            if (providerDown) {
              errorStreak = Math.min(errorStreak + 1, 6);
              const wait = Math.min(120_000, 5_000 * 2 ** (errorStreak - 1));
              eng.setFeedStatus({ provider: provider ?? "unknown", mode: "none", connected: false, tradeLevel: false, quotes: false, greeks: false, lastEventAt: null, latencyMs: null, message: errorMsg ?? "Provider error" });
              set({ feedState: "error", feedMessage: `${errorMsg ?? "Provider error"} — retry in ${Math.round(wait / 1000)}s`, snapshot: eng.evaluate(Date.now()) });
              schedule(wait);
              return;
            }
            errorStreak = 0;
            if (noData) {
              eng.setFeedStatus({ provider: "none", mode: "none", connected: false, tradeLevel: false, quotes: false, greeks: false, lastEventAt: null, latencyMs: null, message: errorMsg ?? "NO LIVE DATA" });
              set({ feedState: "no-live-data", feedMessage: errorMsg, snapshot: eng.evaluate(Date.now()) });
              schedule(60_000);
              return;
            }
            const status: OptionsFeedStatus = {
              provider: provider ?? "unknown", testMode, tradeLagMs: anyDelayed && !anyLive ? 15 * 60_000 : 0, mode: anyLive ? "live" : anyDelayed ? "delayed" : "none", connected: anyLive || anyDelayed,
              tradeLevel: get().tradeLevelAvailable === true, quotes: hasQuotes, greeks: hasGreeks, lastEventAt: Date.now(), latencyMs: latency,
              message: errorMsg ?? undefined,
            };
            eng.setFeedStatus(status);
            set({ testMode, provider, feedState: anyLive ? "live" : anyDelayed ? "delayed" : errorMsg ? "error" : "no-live-data", feedMessage: errorMsg ?? (anyDelayed && !anyLive ? "Provider reports DELAYED / INDICATIVE data" : null) });
            if (!hasTrades && get().tradeLevelAvailable === null) set({ tradeLevelAvailable: false });
          }
          // 2) Trade-level prints for top candidates (when the plan allows).
          if (get().tradeLevelAvailable !== false || get().tradeLevelAvailable === null) {
            for (const id of eng.tradePollCandidates(TRADE_CANDIDATES)) {
              const since = lastTradeSince.get(id) ?? Date.now() - 15 * 60_000;
              const { status, body } = await getJson(`/api/options/trades?contract=${encodeURIComponent(id)}&since=${since}`);
              if (status === 401 || status === 403) { set({ tradeLevelAvailable: false }); break; }
              if (status !== 200) continue;
              set({ tradeLevelAvailable: true });
              const trades = (body.trades as OptionTrade[]) ?? [];
              const quotes = (body.quotes as OptionQuote[]) ?? [];
              // Interleave by time so each print meets the quote live at that moment.
              const events: Array<{ t: number; q?: OptionQuote; tr?: OptionTrade }> = [
                ...quotes.map((q) => ({ t: q.timestamp, q })), ...trades.map((tr) => ({ t: tr.timestamp + 0.5, tr })),
              ].sort((a, b) => a.t - b.t);
              for (const e of events) { if (e.q) eng.ingestQuote(e.q); else if (e.tr) eng.ingestTrade(e.tr); }
              if (trades.length) lastTradeSince.set(id, trades[trades.length - 1].timestamp);
            }
          }
          // 3) Market context (delayed index data, labelled as such).
          if (now - lastMarketAt >= MARKET_INTERVAL_MS) {
            lastMarketAt = now;
            const readings: IndexReading[] = [];
            for (const sym of ["SPY", "QQQ", "IWM", "^VIX"]) {
              await refreshYahoo(sym);
              const y = yahooCtx.get(sym);
              if (y) readings.push({ symbol: sym, changePct: y.changePct, price: y.price, source: "yahoo", delayed: true });
            }
            set({ market: marketContext(readings) });
          }
          // 4) Evaluate, alert, remember.
          const t = Date.now();
          const snap = eng.evaluate(t);
          const isTest = snap.feed.testMode === true;
          const newAlerts = alertsEngine.process(snap.rows, eng.getConfig(), t, snap.feed.provider, isTest);
          const mem = getMemory(isTest);
          mem.observe(snap.rows, t, snap.feed.provider);
          mem.enforceRetention(t);
          mem.flush();
          if (newAlerts.length) {
            if (get().soundOn) playChime(newAlerts.some((a) => a.type === "WHALE TRAP" || a.type === "EXIT WARNING") ? "warn" : "buy");
            for (const a of newAlerts.slice(0, 3)) notify(`${a.test ? "[TEST] " : ""}${a.type} · ${a.label}`, `${a.activitySummary} · Whale ${a.whale} · Early ${a.early}`, a.contractId, !get().soundOn);
          }
          const tg = get().telegram;
          if (tg.configured && newAlerts.length) {
            void postJson("/api/notify/telegram", { kind: "alerts", alerts: newAlerts }).then(({ body }) => {
              const sent = typeof body.sent === "number" ? body.sent : 0;
              const errs = Array.isArray(body.errors) && body.errors.length ? String(body.errors[0]) : null;
              set((st) => ({ telegram: { ...st.telegram, sent: st.telegram.sent + sent, lastError: errs ?? st.telegram.lastError } }));
            }).catch(() => undefined);
          }
          // Daily report once per trading day, after 16:05 New York (i.e. after the close).
          const nyMin = nyMinutes(t);
          if (tg.configured && nyMin >= 16 * 60 + 5) {
            const date = nyTradingDate(t);
            let done = false;
            try { done = localStorage.getItem(reportSentKey(date, isTest)) === "1"; } catch { done = false; }
            if (!done) {
              try { localStorage.setItem(reportSentKey(date, isTest), "1"); } catch { /* storage unavailable */ }
              void postJson("/api/notify/telegram", { kind: "report", report: buildDailyReport(mem.all(), date, isTest) }).catch(() => undefined);
            }
          }
          // Top board: real (non-TEST) data only, during the options sessions:
          // pre-market GTH 07:30–09:25 (select names) and regular 09:30–16:00 NY.
          const tradingDay = isTradingDayNy(t);
          const closeMin = closeMinuteOn(nyDateOf(t));
          const session: OptionsSession = optionsSession(nyMin, tradingDay, closeMin);
          set({ session });
          // GEX: every 10 min in session, every 30 min otherwise (OI is daily; planning before the open).
          if (!isTest && !gexBusy && t - lastGexAt > (session === "PRE" || session === "RTH" ? 10 : 30) * 60_000) void get().refreshGexNow();
          if (tradingDay && nyMin >= 4 * 60 && nyMin < 9 * 60 + 30 && t - lastPremarketAt > 5 * 60_000) void get().scanPremarket();
          // Paper trades & next-day OI checks follow live chain data (real data only).
          if (!isTest) {
            const ls = useLearnStore.getState();
            const today = nyTradingDate(t);
            const bids: Record<string, { bid: number | null; mid: number | null }> = {};
            const oiData: Record<string, { oi: number | null; volume: number | null }> = {};
            for (const [id, q] of liveQuotes) {
              if (t - q.at > LIVE_QUOTE_TTL_MS) { liveQuotes.delete(id); continue; }
              bids[id] = { bid: q.bid, mid: q.mid };
              oiData[id] = { oi: q.oi, volume: q.volume };
            }
            // Streamed engine quotes are newer than the last chain poll: they win.
            for (const r of snap.rows) {
              bids[r.contract.id] = { bid: r.metrics.bid, mid: r.metrics.mid };
              oiData[r.contract.id] = { oi: r.metrics.openInterest ?? oiData[r.contract.id]?.oi ?? null, volume: r.metrics.dayVolume ?? oiData[r.contract.id]?.volume ?? null };
            }
            if (session === "PRE" || session === "RTH" || session === "POST") {
              // Early-close days (13:00): shift the clock so the 15:50 time exit fires 10 min before that close.
              const closed = ls.updateTrades(bids, t, today, nyMin + (16 * 60 - closeMin));
              for (const c of closed.slice(0, 3)) {
                const r = c.exit !== null && c.entry > 0 ? (c.exit / c.entry - 1) * 100 : 0;
                const title = `${c.status === "WIN" ? "🎯 هدف" : c.status === "LOSS" ? "🛑 وقف" : "⏱ خروج بالوقت"} (محاكاة) · ${c.label}`;
                const body = `دخول ${c.entry} → خروج ${c.exit} · ${r >= 0 ? "+" : ""}${r.toFixed(0)}% (${Math.round(((c.exit ?? 0) - c.entry) * 100)}$ للعقد)`;
                if (get().soundOn) playChime(c.status === "WIN" ? "buy" : "warn");
                notify(title, body, `paper-${c.id}`, !get().soundOn);
                if (get().telegram.configured && useTopBoardStore.getState().telegramOn) void postJson("/api/notify/telegram", { kind: "paper", paper: { title, body } }).catch(() => undefined);
              }
            }
            if (nyMin >= 7 * 60) ls.updateOi(oiData, today);
          }
          if (!isTest && (session === "PRE" || session === "RTH")) {
            const startMin = sessionStartMinute(session);
            // Whole-market day type: SPY / QQQ / IWM tape + breadth of the watchlist.
            for (const ix of INDEX_SYMBOLS) if (t - (yahooCtx.get(ix)?.at ?? 0) > MARKET_INTERVAL_MS) await refreshYahoo(ix);
            // One tape per underlying per cycle. (v4.12 called this per contract — thousands of
            // rebuilds with time-zone formatting — which froze the page.)
            const tapeCache = new Map<string, UnderlyingTape | null>();
            const tapeOf = (sym: string): UnderlyingTape | null => {
              if (tapeCache.has(sym)) return tapeCache.get(sym)!;
              const y = yahooCtx.get(sym);
              const sf = serverFlows[sym];
              const lf = sf && Date.now() - sf.timestamp < 120_000 ? sf : null;
              const tape = y?.bars ? tapeFromBars(y.bars, lf?.lastPrice ?? null, lf ? lf.imbalance300 : null, t, nyMinutes, sameNyDay, startMin) : null;
              tapeCache.set(sym, tape);
              return tape;
            };
            const idx = INDEX_SYMBOLS.map((ix) => { const tp = tapeOf(ix); return tp ? readIndex(ix, tp, yahooCtx.get(ix)?.prevClose ?? null) : null; }).filter((x): x is NonNullable<typeof x> => x !== null);
            const watchTapes = s.watchlist.filter((w) => !(INDEX_SYMBOLS as readonly string[]).includes(w)).map(tapeOf).filter((x): x is UnderlyingTape => x !== null);
            const dayType = computeDayType(idx, watchTapes, t);
            const prevKind = get().dayType?.kind;
            set({ dayType });
            if (dayType.kind !== prevKind && (dayType.kind === "TREND_DOWN" || dayType.kind === "TREND_UP")) {
              if (get().soundOn) playChime("warn");
              const title = dayType.kind === "TREND_DOWN" ? "📉 يوم هبوط عام" : "📈 يوم صعود عام";
              notify(title, dayType.reasons.slice(0, 2).join(" · "), `regime-${dayType.kind}`, !get().soundOn);
              if (tg.configured && useTopBoardStore.getState().telegramOn) void postJson("/api/notify/telegram", { kind: "regime", regime: { kind: dayType.kind, strength: dayType.strength, reasons: dayType.reasons.slice(0, 6) } }).catch(() => undefined);
            }
            // Zero-gamma crossings: alert once per crossing (with a small hysteresis band).
            for (const g of Object.values(get().gex)) {
              if (g.flip === null) { gammaSide.delete(g.underlying); continue; }
              const px = tapeOf(g.underlying)?.price ?? null;
              if (!px) continue;
              const prev = gammaSide.get(g.underlying);
              const side = px > g.flip * (1 + FLIP_HYSTERESIS) ? "above" : px < g.flip * (1 - FLIP_HYSTERESIS) ? "below" : prev?.side;
              if (!side) continue;
              gammaSide.set(g.underlying, { side, flip: g.flip });
              if (prev && prev.side !== side && Math.abs(prev.flip - g.flip) / g.flip < 0.02) {
                const title = `⚡ ${g.underlying} ${side === "below" ? "كسر الزيرو جاما للأسفل" : "تجاوز الزيرو جاما للأعلى"} (${g.flip})`;
                const body = side === "below"
                  ? `السعر ${px.toFixed(2)} تحت الانقلاب: جاما سلبية — الحركات تتضخم في الاتجاهين، تابع الزخم ولا تفترض الهبوط.`
                  : `السعر ${px.toFixed(2)} فوق الانقلاب: جاما إيجابية — الحركات تُكبح، توقّع ارتداداً ونطاقاً.`;
                if (get().soundOn) playChime(side === "below" ? "warn" : "buy");
                notify(title, body, `gamma-${g.underlying}-${side}`, !get().soundOn);
                if (tg.configured && useTopBoardStore.getState().telegramOn) void postJson("/api/notify/telegram", { kind: "gamma", gamma: { title, body } }).catch(() => undefined);
              }
            }
            const ls = useLearnStore.getState();
            const hourKey = String(Math.floor(nyMin / 60)).padStart(2, "0");
            const pxOf = (u: string) => tapeOf(u)?.price ?? null;
            const views = analyzeAll(snap.rows, { market: get().market, footprints: snap.footprints }).map((v0) => {
              // Next-day OI evidence + what paper trades taught us (bounded ±10).
              let v = v0;
              const adjust = { base: v0.conviction, oi: 0, learned: 0, gamma: 0, regime: 0 };
              const oi = ls.oiVerdictFor(v.contractId);
              if (oi) { adjust.oi = oi.verdict === "OPENED" ? 6 : oi.verdict === "CLOSED" ? -4 : 0; v = { ...v, oiVerdict: oi.verdict, conviction: Math.max(0, Math.min(100, v.conviction + adjust.oi)) }; }
              const gx = get().gex[v.underlying];
              const learned = learnedAdjustment(ls.model, { hour: hourKey, underlying: v.underlying, dayType: dayType.kind, session, right: v.right, dteBucket: dteBucket(v.dte), premiumBucket: premiumBucket(v.mid ?? 0), oiConfirmed: oi?.verdict === "OPENED", passed: v.checks.filter((c) => c.status === "pass").map((c) => c.key), gamma: gammaZone(gx, pxOf(v.underlying)) });
              adjust.learned = learned.adjust;
              if (learned.adjust) v = { ...v, conviction: Math.max(0, Math.min(100, v.conviction + learned.adjust)), learned };
              // Dealer gamma: amplified vs dampened moves, and ideas pressing into a wall.
              const ga = gexAdjust(gx, v.right, pxOf(v.underlying));
              adjust.gamma = ga.adjust;
              if (ga.adjust) v = { ...v, conviction: Math.max(0, Math.min(100, v.conviction + ga.adjust)), risks: ga.adjust < 0 && ga.note ? [ga.note, ...v.risks] : v.risks };
              const adj = regimeAdjust(dayType.kind, v.right);
              adjust.regime = adj;
              v = { ...v, adjust };
              if (!adj) return v;
              const conviction = Math.max(0, Math.min(100, v.conviction + adj));
              const verdict = adj < 0 ? (conviction < 35 ? "AVOID" : v.verdict === "READY" ? "WATCH" : v.verdict) : v.verdict;
              return { ...v, conviction, verdict, risks: adj < 0 ? [dayType.kind === "TREND_DOWN" ? "عكس اتجاه السوق: يوم هبوط عام" : "عكس اتجاه السوق: يوم صعود عام", ...v.risks] : v.risks };
            }).sort((a, b) => b.conviction - a.conviction);
            const tb = useTopBoardStore.getState();
            const events = tb.apply(views, t, nyTradingDate(t));
            if (events.length) ls.watchOi(events.map((ev) => ({ contractId: ev.entry.id, underlying: ev.entry.underlying, label: ev.entry.label, date: nyTradingDate(t), oi: ev.entry.openInterest ?? 0, volume: ev.entry.dayVolume ?? 0 })));
            const featuresOf = (e: (typeof events)[number]["entry"]): CandidateFeatures => ({
              hour: hourKey, underlying: e.underlying, dayType: dayType.kind, session, right: e.right, dteBucket: dteBucket(e.dte),
              premiumBucket: premiumBucket(e.ask ?? e.lastMid ?? 0), oiConfirmed: e.oiVerdict === "OPENED", passed: e.checks.filter((c) => c.status === "pass").map((c) => c.key),
              gamma: gammaZone(get().gex[e.underlying], pxOf(e.underlying)),
            });
            // Shadow trade for every idea that joins the board (entered at its ask, no signal needed):
            // lets the learner compare "GO signals" with "the board without a signal".
            for (const ev of events) {
              const e = ev.entry, ask = e.ask ?? e.lastMid;
              if (!ask || ask <= 0) continue;
              const xp = exitParamsFor(ls.exitParams, dteBucket(e.dte), premiumBucket(ask), e.dte);
              ls.openTrade({ contractId: e.id, label: e.label, ask, stop: Math.round(ask * (1 - xp.stopFrac) * 100) / 100, target: Math.round(ask * xp.targetMult * 100) / 100, expiration: e.expiration, now: t, date: nyTradingDate(t), source: "board", maxHoldMin: xp.maxHoldMin,
                features: { ...featuresOf(e), conviction: e.conviction, okCount: 0, buyShareEstimated: e.buyShareEstimated, adj: e.adjust ?? null } });
            }
            // Entry signals for the board's ideas (when to enter / at what price).
            const mkt = get().market;
            const signals: Record<string, EntrySignal> = {};
            for (const e of useTopBoardStore.getState().board.entries) {
              const tape = tapeOf(e.underlying);
              const fx = featuresOf(e);
              const blk = ls.autoBlock ? learnedBlock(ls.model, fx) : null;
              const xp = exitParamsFor(ls.exitParams, fx.dteBucket, fx.premiumBucket, e.dte);
              signals[e.id] = evaluateEntry({
                exit: xp, learnedBlock: blk ? blk.text : null,
                right: e.right, ask: e.ask, bid: e.bid, mid: e.lastMid, entryMid: e.entryMid, plan: e.plan, checks: e.checks, buyShare: e.buyShare,
                dte: e.dte, earningsInDays: e.earningsInDays ?? null, marketModifier: mkt ? (e.right === "call" ? mkt.callModifier : mkt.putModifier) : null,
                dayType: dayType.kind, session,
                eventBlock: eventBlockAt(nyTradingDate(t), nyMin),
                extraNotes: (() => {
                  const g = get().gex[e.underlying];
                  if (!g || !tape?.price) return [];
                  const ga = gexAdjust(g, e.right, tape.price);
                  return [...(ga.note ? [`${ga.note} (${ga.adjust > 0 ? "+" : ""}${ga.adjust})`] : []), ...gexNotes(g, e.right, tape.price)];
                })(),
                learnedNote: e.learned?.adjust ? `التعلّم من النتائج: ${e.learned.adjust > 0 ? "+" : ""}${e.learned.adjust} (${e.learned.reasons[0] ?? ""})` : null,
              }, tape, nyMin, useTopBoardStore.getState().riskDollars, t);
            }
            // Diversification: new GO signals must fit the open book (per stock / cluster / direction / risk).
            {
              const tbs = useTopBoardStore.getState();
              const rules = { ...DEFAULT_DIVERSIFY(tbs.riskDollars), ...tbs.diversify };
              const openBook = ls.trades.filter((x) => x.status === "OPEN" && (x.source ?? "go") === "go")
                .map((x) => ({ underlying: x.features.underlying, right: x.features.right, risk: tbs.riskDollars }));
              const cands = tbs.board.entries.filter((e) => signals[e.id]?.state === "GO" && !e.goAt)
                .map((e) => ({ id: e.id, underlying: e.underlying, right: e.right, conviction: e.conviction, risk: tbs.riskDollars }));
              const blockedIds = diversify(cands, openBook, rules, dayType.kind === "TREND_DOWN" || dayType.kind === "TREND_UP");
              for (const [id, why] of Object.entries(blockedIds)) signals[id] = { ...signals[id], state: "BLOCKED", headline: why };
              // v4.24 daily risk manager: loss limit + max open independent bets.
              const rt = riskToday(ls.trades, nyTradingDate(t), ls.risk, nyTradingDate);
              for (const c of cands) {
                if (blockedIds[c.id]) continue;
                const g = riskGate(rt, ls.risk, { underlying: c.underlying, right: c.right }, ls.trades);
                if (!g.ok) signals[c.id] = { ...signals[c.id], state: "BLOCKED", headline: g.reason ?? "حد المخاطرة" };
              }
            }
            const fired = useTopBoardStore.getState().applySignals(signals, t);
            for (const e of fired) {
              const sig = e.signal;
              const ask = e.goAsk ?? e.ask;
              if (!sig || !ask || sig.stop === null || sig.target === null) continue;
              const features: PaperFeatures = {
                conviction: e.conviction, okCount: sig.okCount, dayType: dayType.kind, session, hour: hourKey, right: e.right, underlying: e.underlying,
                dteBucket: dteBucket(e.dte), premiumBucket: premiumBucket(ask), passed: e.checks.filter((c) => c.status === "pass").map((c) => c.key),
                buyShareEstimated: e.buyShareEstimated, oiConfirmed: e.oiVerdict === "OPENED",
                gamma: gammaZone(get().gex[e.underlying], pxOf(e.underlying)),
                adj: e.adjust ?? null,
                tape: tapeVsMarket(dayType.kind, e.right),
              };
              const xpo = exitParamsFor(ls.exitParams, dteBucket(e.dte), premiumBucket(ask), e.dte);
              const opened = ls.openTrade({ contractId: e.id, label: e.label, ask, stop: sig.stop, target: sig.target, expiration: e.expiration, now: t, date: nyTradingDate(t), features, maxHoldMin: xpo.maxHoldMin, qty: qtyFor(e.conviction, ls.risk) });
              if (opened) void openAbShadows(opened, e, features);
              if (opened && tg.configured && tb.telegramOn) {
                void postJson("/api/notify/telegram", { kind: "paper", paper: { title: `🤖 دخول آلي (محاكاة) · ${opened.label}`, body: `دخول ${opened.entry} · وقف ${opened.stop} · هدف ${opened.target} · ${sig.okCount}/5 تأكيدات` } }).catch(() => undefined);
              }
            }
            if (fired.length) {
              if (get().soundOn) playChime("buy");
              for (const e of fired.slice(0, 3)) notify(`🚀 ادخل · ${e.label}`, e.signal?.headline ?? e.thesis, `go-${e.id}`, !get().soundOn);
            }
            if (fired.length && tg.configured && tb.telegramOn) {
              const go = fired.slice(0, 3).map((e) => ({
                type: "go" as const, label: e.label, conviction: e.conviction, verdict: e.verdict, thesis: e.signal?.headline ?? e.thesis,
                mid: e.lastMid, entryLo: e.plan?.entryLo ?? null, entryHi: e.signal?.maxEntry ?? null, stop: e.signal?.stop ?? null, t1: e.signal?.target ?? null,
                out: e.signal ? `${e.signal.contracts} عقد · ${e.signal.cost}$ · مخاطرة ${e.signal.riskDollars}$` : null, rank: null,
              }));
              void postJson("/api/notify/telegram", { kind: "top10", top: go }).catch(() => undefined);
            }
            if (events.length && tg.configured && tb.telegramOn) {
              const entries = useTopBoardStore.getState().board.entries;
              const top = events.slice(0, 3).map((ev) => ({
                type: ev.type, label: ev.entry.label, conviction: ev.entry.conviction, verdict: ev.entry.verdict, thesis: ev.entry.thesis,
                mid: ev.entry.lastMid, entryLo: ev.entry.plan?.entryLo ?? null, entryHi: ev.entry.plan?.entryHi ?? null, stop: ev.entry.plan?.stop ?? null, t1: ev.entry.plan?.t1 ?? null,
                out: ev.type === "replaced" ? ev.out.label : ev.type === "upgraded" ? ev.from : null,
                rank: entries.findIndex((e) => e.id === ev.entry.id) + 1 || null,
              }));
              void postJson("/api/notify/telegram", { kind: "top10", top }).catch(() => undefined);
            }
          }
          set((st) => ({ snapshot: snap, lastCycleAt: t, alerts: [...newAlerts, ...st.alerts].slice(0, 100), outcomes: summarizeOutcomes(mem.all()) }));
        } catch (e) {
          set({ feedState: "error", feedMessage: e instanceof Error ? e.message : String(e) });
        }
        schedule(TRADES_INTERVAL_MS);
      };
      const schedule = (ms: number) => {
        if (timer) clearTimeout(timer);
        if (get().running) timer = setTimeout(() => void cycle(), ms);
      };
      return {
        running: false, feedState: "idle", feedMessage: null, testMode: false, provider: null, tradeLevelAvailable: null,
        watchlist: ["SPY", "QQQ", "NVDA", "TSLA", "AAPL", "AMD"], mode: "balanced", dayType: null, session: "CLOSED", gex: {}, premarket: null, gexStatus: null, scanExtras: [],
        premiumMin: 0.1, premiumMax: 0.3, dteMin: 3, dteMax: 45, sortKey: "early", filters: DEFAULT_FILTERS,
        snapshot: null, alerts: [], market: null, underlyingFlows: {}, outcomes: null, lastCycleAt: null, soundOn: false,
        telegram: { configured: false, tokenSet: false, lastError: null, sent: 0 },
        checkTelegram: async () => {
          try {
            const { status, body } = await getJson("/api/notify/telegram");
            if (status === 200) set((st) => ({ telegram: { ...st.telegram, configured: body.configured === true, tokenSet: body.tokenSet === true } }));
          } catch { /* stays unconfigured */ }
        },
        testTelegram: async () => {
          const { status, body } = await postJson("/api/notify/telegram", { kind: "test" });
          if (status === 200) return "تم الإرسال — تحقق من تيليجرام";
          return String(body.error ?? `HTTP ${status}`);
        },
        buildReport: (date) => {
          const test = get().testMode;
          const day = date ?? nyTradingDate(Date.now());
          const r = buildDailyReport(getMemory(test).all(), day, test);
          // v4.24: today's GO paper trades per independent bet
          const go = useLearnStore.getState().trades.filter((x) => (x.source ?? "go") === "go" && x.entryDate === day);
          if (go.length) {
            const closed = go.filter((x) => x.status !== "OPEN");
            const b = betStats(closed);
            r.paper = { trades: go.length, bets: new Set(go.map(betKey)).size, betWins: b.wins, dollars: closed.reduce((a, x) => a + closedDollars(x), 0) };
          }
          return r;
        },
        sendReport: async (date) => {
          const report = get().buildReport(date);
          const { status, body } = await postJson("/api/notify/telegram", { kind: "report", report });
          if (status === 200 && body.sent === 1) return "تم إرسال التقرير";
          return String(body.error ?? body.skipped ?? `HTTP ${status}`);
        },
        start: () => {
          if (get().running) return;
          if (otherRunner()) {
            set({ feedMessage: "الماسح يعمل في تبويب آخر. أوقفه هناك أو أغلق ذلك التبويب ثم حاول خلال دقيقة." });
            return;
          }
          beatRunner();
          void get().checkTelegram();
          lastChainAt = 0; lastMarketAt = 0;
          set({ running: true, feedState: "starting", feedMessage: null });
          void cycle();
        },
        stop: () => {
          if (timer) clearTimeout(timer);
          timer = null;
          releaseRunner();
          set({ running: false, feedState: "idle" });
        },
        refreshGexNow: async () => {
          if (gexBusy) return;
          gexBusy = true; lastGexAt = Date.now();
          set({ gexStatus: "يحسب مستويات الجاما…" });
          try {
            const syms = [...new Set(["SPY", "QQQ", ...useTopBoardStore.getState().board.entries.map((e) => e.underlying), ...get().watchlist])].slice(0, 8);
            const res = await refreshGexDetailed(syms);
            if (Object.keys(res.gex).length) set((st) => ({ gex: { ...st.gex, ...res.gex } }));
            set({ gexStatus: res.error });
          } finally { gexBusy = false; }
        },
        scanPremarket: async () => {
          if (premarketBusy) return;
          premarketBusy = true; lastPremarketAt = Date.now();
          try {
            const now = Date.now();
            const today = nyTradingDate(now);
            const syms = [...new Set([...get().watchlist, ...PREMARKET_UNIVERSE])].slice(0, 45);
            const opened = new Map<string, number>();
            for (const w of useLearnStore.getState().oiWatch) if (w.verdict === "OPENED" && w.checkedDate === today) opened.set(w.underlying, (opened.get(w.underlying) ?? 0) + 1);
            const liveSyms = new Set((get().snapshot?.rows ?? []).filter((r) => (r.metrics.dayVolume ?? 0) > 0).map((r) => r.contract.underlying));
            const inputs: PremarketInput[] = [];
            for (const sym of syms) {
              try {
                const { status, body } = await getJson(`/api/yahoo/chart/${encodeURIComponent(sym)}?interval=5m&range=5d`);
                if (status !== 200) continue;
                // Gap = latest pre-market print vs the last REGULAR close (same rule as the watch board).
                const ext = parseYahooChart(body);
                const prevClose = ext.session === "pre" && ext.price !== null && ext.changePct !== null ? ext.price / (1 + ext.changePct / 100) : null;
                const price = ext.session === "pre" ? ext.price : null;
                const priceAt = ext.session === "pre" ? ext.priceAt ?? null : null;
                // Volume pace: today's pre-market volume vs the previous day's pre-market volume over the same window.
                const r = (body.chart as { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ volume?: (number | null)[] }> } }> })?.result?.[0];
                const ts = r?.timestamp ?? [], vols = r?.indicators?.quote?.[0]?.volume ?? [];
                const nowMin = Math.min(nyMinutes(now), 9 * 60 + 30);
                let pmVol = 0, prevDay = "";
                const byDay = new Map<string, number>();
                for (let i = 0; i < ts.length; i++) {
                  const ms = ts[i] * 1000, v = vols[i] ?? 0, d = nyTradingDate(ms), m = nyMinutes(ms);
                  if (m < 4 * 60 || m >= nowMin) continue;
                  if (d === today) pmVol += v || 0;
                  else { byDay.set(d, (byDay.get(d) ?? 0) + (v || 0)); if (d > prevDay) prevDay = d; }
                }
                const refVol = prevDay ? byDay.get(prevDay) ?? null : null;
                inputs.push({ symbol: sym, prevClose, price, priceAt, premarketVolume: pmVol, refVolume: refVol && refVol > 0 ? refVol : null, earningsToday: false, oiOpened: opened.get(sym) ?? 0, optionsLivePre: get().session === "PRE" && liveSyms.has(sym) });
              } catch { /* skip */ }
            }
            let picks = rankPremarket(inputs);
            // Earnings only for the top candidates (cached per day).
            for (const p of picks.slice(0, 15)) {
              const at = await earningsAtFor(p.symbol, today);
              if (at && nyTradingDate(at) === today) {
                const inp = inputs.find((x) => x.symbol === p.symbol)!;
                inp.earningsToday = true;
              }
            }
            picks = rankPremarket(inputs);
            set({ premarket: { picks, at: now, date: today } });
            const tg = get().telegram;
            if (tg.configured && useTopBoardStore.getState().telegramOn && nyMinutes(now) >= 9 * 60 && premarketTelegramDate !== today && picks.length) {
              premarketTelegramDate = today;
              void postJson("/api/notify/telegram", { kind: "premarket", picks: picks.slice(0, 8).map((p) => ({ symbol: p.symbol, score: p.score, gapPct: p.gapPct, reasons: p.reasons })) }).catch(() => undefined);
            }
          } finally { premarketBusy = false; }
        },
        setWatchlist: (symbols) => {
          const clean = [...new Set(symbols.map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z][A-Z0-9.]{0,9}$/.test(x)))].slice(0, MAX_HUNTER_SYMBOLS);
          if (!clean.length) return;
          const prev = get().watchlist;
          if (clean.length === prev.length && clean.every((x, i) => x === prev[i])) return;
          watchGen++;
          engine?.reset(); lastTradeSince = new Map(); lastChainAt = 0;
          set({ watchlist: clean, snapshot: null });
          // Scan the new list right away instead of waiting for the next cycle.
          if (get().running) schedule(50);
        },
        setMode: (mode) => { set({ mode }); if (engine) getEngine(get()); },
        setRange: (r) => { set(r); engine?.reset(); lastChainAt = 0; },
        setSort: (sortKey) => set({ sortKey }),
        setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
        clearAlerts: () => set({ alerts: [] }),
        toggleSound: () => set((s) => ({ soundOn: !s.soundOn })),
      };
    },
    {
      name: "stockflow-options-hunter",
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (s: OptionsHunterState) => ({ watchlist: s.watchlist, mode: s.mode, premiumMin: s.premiumMin, premiumMax: s.premiumMax, dteMin: s.dteMin, dteMax: s.dteMax, sortKey: s.sortKey, filters: s.filters, soundOn: s.soundOn }),
    },
  ),
);

/** Exposed for the replay/memory panel. */
export function getContractMemory(): ContractMemory {
  return getMemory(useOptionsHunterStore.getState().testMode);
}
export function getHunterEngine(): OptionsHunterEngine | null {
  return engine;
}
