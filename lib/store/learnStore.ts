"use client";
/**
 * Persisted learning data: paper trades of every GO signal and next-day OI
 * watches. The learned model is derived on demand (not persisted).
 */
import { DEFAULT_RISK, type RiskSettings } from "@/lib/options/risk";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { fileBackedStorage } from "@/lib/store/fileStorage";
import { openPaperTrade, updatePaperTrade, returnPct, exitLooksBroken, type PaperFeatures, type PaperTrade } from "@/lib/options/paperSim";
import { confirmOi, newOiWatch, type OiWatch } from "@/lib/options/oiConfirm";
import { buildModel, FEATURE_AR, type LearnedModel } from "@/lib/options/learning";
import { describeExit, BUCKET_AR, type ExitParams } from "@/lib/options/tuning";

export interface JournalEntry { at: number; text: string }

/** Human-readable changes between two models (for the learning journal). */
function diffModels(a: LearnedModel, b: LearnedModel, now: number): JournalEntry[] {
  const out: JournalEntry[] = [];
  if (!a.ready && b.ready) out.push({ at: now, text: `بدأ التعلّم: ${b.total} صفقة مغلقة، نسبة النجاح الأساسية ${Math.round(b.baseWinRate * 100)}%` });
  const ak = new Set(a.blocks.map((x) => x.feature + "|" + x.value));
  const bk = new Set(b.blocks.map((x) => x.feature + "|" + x.value));
  for (const x of b.blocks) if (!ak.has(x.feature + "|" + x.value)) out.push({ at: now, text: `⛔ ظرف خاسر جديد: ${x.text}` });
  for (const x of a.blocks) if (!bk.has(x.feature + "|" + x.value)) out.push({ at: now, text: `✅ رُفع المنع عن: ${FEATURE_AR[x.feature] ?? x.feature} «${x.value}» (تحسنت النتائج)` });
  for (const c of b.checkWeights) {
    const prev = a.checkWeights.find((x) => x.key === c.key);
    if (c.edge !== null && prev?.edge !== null && prev?.edge !== undefined && Math.sign(c.edge) !== Math.sign(prev.edge) && Math.abs(c.edge) >= 0.1) {
      out.push({ at: now, text: `${FEATURE_AR["check:" + c.key]}: صار ${c.edge > 0 ? "يميّز الرابحة" : "لا يميّز الرابحة"} (${c.edge > 0 ? "+" : ""}${Math.round(c.edge * 100)} نقطة)` });
    }
  }
  return out;
}

const MAX_TRADES = 1000;
/**
 * v4.23: at most this many OPEN trades on the same underlying + direction (per source).
 * Ten SPY puts opened in the same hour are one bet on "SPY falls", not ten — they would
 * multiply the risk and make one market move look like ten wins (or ten losses).
 */
export const MAX_OPEN_PER_BET = 2;
const MAX_WATCH = 800;
const WATCH_TTL_DAYS = 10;

export interface PaperEvent { id: string; type: "open" | "win" | "loss" | "time"; label: string; entry: number; exit: number | null; pct: number | null; stop: number; target: number; at: number }

interface LearnState {
  /** Recent open/close events for on-screen alerts (not persisted). */
  events: PaperEvent[];
  /** Show the on-screen paper-trade alerts. */
  alertsOn: boolean;
  setAlertsOn: (on: boolean) => void;
  dismissEvent: (id: string) => void;
  trades: PaperTrade[];
  oiWatch: OiWatch[];
  /** Derived; rebuilt when trades close. */
  model: LearnedModel;
  openTrade: (x: { contractId: string; label: string; ask: number; stop: number; target: number; expiration: string; now: number; date: string; features: PaperFeatures; source?: "go" | "board" | "ab"; maxHoldMin?: number | null; ab?: PaperTrade["ab"]; qty?: number }) => PaperTrade | null;
  /** v4.24 daily risk manager settings. */
  risk: RiskSettings;
  setRisk: (r: Partial<RiskSettings>) => void;
  /** Mark a trade as part of an A/B group (v4.24). */
  tagAb: (id: string, ab: NonNullable<PaperTrade["ab"]>) => void;
  updateTrades: (quotes: Record<string, { bid: number | null; mid: number | null }>, now: number, today: string, nyMinute: number) => PaperTrade[];
  watchOi: (items: Array<{ contractId: string; underlying: string; label: string; date: string; oi: number; volume: number }>) => void;
  updateOi: (data: Record<string, { oi: number | null; volume: number | null }>, today: string) => OiWatch[];
  /** Contract ids that need prices / OI from the chain (open trades + pending OI checks). */
  followIds: () => string[];
  oiVerdictFor: (contractId: string) => OiWatch | null;
  resetTrades: () => void;
  /** Merge trades / OI checks / journal / exit rules from an exported sof-performance JSON (v4.22). */
  importExport: (data: unknown) => { added: number; updated: number; total: number; error?: string };
  rebuildModel: () => void;
  /** Applied exit rules per bucket ("all", "premium:…", "dte:…"). */
  exitParams: Record<string, ExitParams>;
  applyExit: (bucket: string, p: ExitParams) => void;
  clearExit: (bucket: string) => void;
  /** Use learned "losing condition" blocks for entries. */
  autoBlock: boolean;
  setAutoBlock: (on: boolean) => void;
  journal: JournalEntry[];
}

const emptyModel = (): LearnedModel => buildModel([]);

export const useLearnStore = create<LearnState>()(
  persist(
    (set, get) => ({
      trades: [],
      oiWatch: [],
      events: [],
      alertsOn: true,
      exitParams: {},
      autoBlock: true,
      journal: [],
      applyExit: (bucket, p) => set({ exitParams: { ...get().exitParams, [bucket]: p }, journal: [{ at: Date.now(), text: `🔧 طُبّق خروج جديد لـ ${BUCKET_AR(bucket)}: ${describeExit(p)}` }, ...get().journal].slice(0, 100) }),
      clearExit: (bucket) => { const e = { ...get().exitParams }; delete e[bucket]; set({ exitParams: e, journal: [{ at: Date.now(), text: `↩️ رجوع للخروج الافتراضي لـ ${BUCKET_AR(bucket)}` }, ...get().journal].slice(0, 100) }); },
      setAutoBlock: (on) => set({ autoBlock: on }),
      setAlertsOn: (on) => set({ alertsOn: on }),
      dismissEvent: (id) => set({ events: get().events.filter((e) => e.id !== id) }),
      model: emptyModel(),
      openTrade: (x) => {
        const src = x.source ?? "go";
        const open = get().trades.some((t) => t.contractId === x.contractId && t.status === "OPEN" && (t.source ?? "go") === src);
        if (open) return null;
        const sameBet = src === "ab" ? 0 : get().trades.filter((t) => t.status === "OPEN" && (t.source ?? "go") === src
          && t.features?.underlying === x.features.underlying && t.features?.right === x.features.right).length;
        if (sameBet >= MAX_OPEN_PER_BET) return null;
        const tr = openPaperTrade(x);
        // Keep price paths only for the most recent 300 trades (storage budget).
        const trades = [tr, ...get().trades].slice(0, MAX_TRADES).map((t, i) => (i >= 300 && t.path ? { ...t, path: undefined } : t));
        if (src !== "go") { set({ trades }); return tr; }
        const ev: PaperEvent = { id: `open|${tr.id}`, type: "open", label: tr.label, entry: tr.entry, exit: null, pct: null, stop: tr.stop, target: tr.target, at: x.now };
        set({ trades, events: [ev, ...get().events].slice(0, 20) });
        return tr;
      },
      updateTrades: (quotes, now, today, nyMinute) => {
        const closed: PaperTrade[] = [];
        const trades = get().trades.map((t) => {
          const q = quotes[t.contractId];
          if (t.status !== "OPEN") return q && t.shadowUntil && now <= t.shadowUntil ? updatePaperTrade(t, q.bid, now, today, nyMinute, q.mid) : t;
          const n = updatePaperTrade(t, q ? q.bid : null, now, today, nyMinute, q ? q.mid : null);
          if (n.status !== "OPEN" && (n.source ?? "go") === "go") closed.push(n);
          return n;
        });
        if (!closed.length) {
          // Avoid persisting + re-rendering when nothing moved.
          const prev = get().trades;
          if (trades.some((x, i) => x !== prev[i] && (x.lastBid !== prev[i].lastBid || x.status !== prev[i].status || x.maxBid !== prev[i].maxBid || (x.path?.length ?? 0) !== (prev[i].path?.length ?? 0) || x.lastMid !== prev[i].lastMid))) set({ trades });
          return closed;
        }
        const evs: PaperEvent[] = closed.map((c) => ({ id: `close|${c.id}`, type: c.status === "WIN" ? "win" : c.status === "LOSS" ? "loss" : "time", label: c.label, entry: c.entry, exit: c.exit, pct: returnPct(c), stop: c.stop, target: c.target, at: now }));
        const model = buildModel(trades);
        const j = diffModels(get().model, model, now);
        set({ trades, model, events: [...evs, ...get().events].slice(0, 20), journal: [...j, ...get().journal].slice(0, 100) });
        return closed;
      },
      watchOi: (items) => {
        const have = new Set(get().oiWatch.map((w) => `${w.contractId}|${w.date}`));
        const add = items.filter((i) => !have.has(`${i.contractId}|${i.date}`) && i.volume > 0).map(newOiWatch);
        if (add.length) set({ oiWatch: [...add, ...get().oiWatch].slice(0, MAX_WATCH) });
      },
      updateOi: (data, today) => {
        const confirmed: OiWatch[] = [];
        const cutoff = new Date(Date.now() - WATCH_TTL_DAYS * 86_400_000).toISOString().slice(0, 10);
        const oiWatch = get().oiWatch.filter((w) => w.date >= cutoff).map((w) => {
          const d = data[w.contractId];
          if (!d) return w;
          if (w.date === today) {
            // Same day: keep the day's volume current (OI is fixed intraday).
            return d.volume !== null && d.volume > w.volume ? { ...w, volume: d.volume } : w;
          }
          if (w.verdict === "PENDING" && d.oi !== null) {
            const n = confirmOi(w, d.oi, today);
            if (n.verdict !== "PENDING") confirmed.push(n);
            return n;
          }
          return w;
        });
        const prevW = get().oiWatch;
        if (oiWatch.length !== prevW.length || oiWatch.some((w, i) => w !== prevW[i])) set({ oiWatch });
        return confirmed;
      },
      followIds: () => {
        // Open trades first (they must never lose their price), then shadow windows, then
        // recent next-day OI checks. OI checks older than 4 days are dropped from the feed:
        // expired/illiquid contracts never resolve and would crowd the request.
        const oiCutoff = new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 10);
        return [...new Set([
          ...get().trades.filter((t) => t.status === "OPEN").map((t) => t.contractId),
          ...get().trades.filter((t) => t.status !== "OPEN" && t.shadowUntil !== undefined && Date.now() <= t.shadowUntil && !!t.path).map((t) => t.contractId),
          ...get().oiWatch.filter((w) => w.verdict === "PENDING" && w.date >= oiCutoff).map((w) => w.contractId),
        ])];
      },
      oiVerdictFor: (id) => get().oiWatch.find((w) => w.contractId === id && w.verdict !== "PENDING") ?? null,
      resetTrades: () => set({ trades: [], model: emptyModel() }),
      risk: DEFAULT_RISK,
      setRisk: (r) => set({ risk: { ...get().risk, ...r } }),
      tagAb: (id, ab) => set({ trades: get().trades.map((t) => (t.id === id ? { ...t, ab } : t)) }),
      importExport: (data) => {
        const d = (data ?? {}) as { trades?: PaperTrade[]; oiWatch?: OiWatch[]; journal?: JournalEntry[]; exitParams?: Record<string, ExitParams>; appVersion?: string; state?: { trades?: PaperTrade[]; oiWatch?: OiWatch[]; journal?: JournalEntry[]; exitParams?: Record<string, ExitParams> } };
        const src = Array.isArray(d.trades) ? d : d.state && Array.isArray(d.state.trades) ? d.state : null; // export file or raw data/oft-learn-v1.json
        if (!src || !Array.isArray(src.trades)) return { added: 0, updated: 0, total: get().trades.length, error: "الملف لا يحتوي صفقات (trades)" };
        // Exports made before v4.10 may hold exits taken on broken pre-market quotes: repair them like the v2 migration.
        const v = String(d.appVersion ?? "9.9.9").split(".").map(Number);
        const old = (v[0] ?? 0) < 4 || ((v[0] ?? 0) === 4 && (v[1] ?? 0) < 10);
        const incoming = src.trades
          .filter((t) => t && typeof t.id === "string" && typeof t.contractId === "string" && t.entry > 0)
          .map((t) => (old && exitLooksBroken(t) ? { ...t, status: "OPEN" as const, exit: null, exitAt: null, repaired: true } : t));
        const byId = new Map(get().trades.map((t) => [t.id, t]));
        let added = 0, updated = 0;
        for (const t of incoming) {
          const cur = byId.get(t.id);
          if (!cur) { byId.set(t.id, t); added++; continue; }
          // Same trade in both: keep the more advanced copy (closed beats open, then the later update).
          const better = (cur.status === "OPEN" && t.status !== "OPEN") || (cur.status === t.status && (t.lastAt ?? 0) > (cur.lastAt ?? 0));
          if (better) { byId.set(t.id, t); updated++; }
        }
        const trades = [...byId.values()].sort((a, b) => b.entryAt - a.entryAt).slice(0, MAX_TRADES);
        const oiKey = (w: OiWatch) => `${w.contractId}|${w.date}`;
        const oi = new Map(get().oiWatch.map((w) => [oiKey(w), w]));
        for (const w of Array.isArray(src.oiWatch) ? src.oiWatch : []) if (w && !oi.has(oiKey(w))) oi.set(oiKey(w), w);
        const jKey = (j: JournalEntry) => `${j.at}|${j.text}`;
        const jIds = new Set(get().journal.map(jKey));
        const journal = [...get().journal, ...(Array.isArray(src.journal) ? src.journal.filter((j) => j && !jIds.has(jKey(j))) : [])].sort((a, b) => b.at - a.at);
        const exitParams = { ...(src.exitParams ?? {}), ...get().exitParams };
        set({ trades, oiWatch: [...oi.values()], journal, exitParams, model: buildModel(trades) });
        return { added, updated, total: trades.length };
      },
      rebuildModel: () => set({ model: buildModel(get().trades) }),
    }),
    {
      name: "oft-learn-v1",
      version: 2,
      // v2: reopen trades the old simulator closed on a broken quote (bid 0 / absurd spread,
      // mostly at the 07:30 pre-market open). They resume from the next valid quote.
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Partial<LearnState>;
        if (version < 2 && Array.isArray(p.trades)) {
          p.trades = p.trades.map((t) => (exitLooksBroken(t) ? { ...t, status: "OPEN" as const, exit: null, exitAt: null, repaired: true } : t));
        }
        return p as LearnState;
      },
      storage: createJSONStorage(() => fileBackedStorage),
      skipHydration: true,
      partialize: (s) => ({ trades: s.trades, oiWatch: s.oiWatch, alertsOn: s.alertsOn, exitParams: s.exitParams, autoBlock: s.autoBlock, journal: s.journal, risk: s.risk }),
    },
  ),
);
