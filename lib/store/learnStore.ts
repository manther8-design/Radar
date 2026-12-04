"use client";
/**
 * Persisted learning data: paper trades of every GO signal and next-day OI
 * watches. The learned model is derived on demand (not persisted).
 */
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "@/lib/store/safeStorage";
import { openPaperTrade, updatePaperTrade, returnPct, type PaperFeatures, type PaperTrade } from "@/lib/options/paperSim";
import { confirmOi, newOiWatch, type OiWatch } from "@/lib/options/oiConfirm";
import { buildModel, type LearnedModel } from "@/lib/options/learning";

const MAX_TRADES = 1000;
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
  openTrade: (x: { contractId: string; label: string; ask: number; stop: number; target: number; expiration: string; now: number; date: string; features: PaperFeatures }) => PaperTrade | null;
  updateTrades: (quotes: Record<string, { bid: number | null; mid: number | null }>, now: number, today: string, nyMinute: number) => PaperTrade[];
  watchOi: (items: Array<{ contractId: string; underlying: string; label: string; date: string; oi: number; volume: number }>) => void;
  updateOi: (data: Record<string, { oi: number | null; volume: number | null }>, today: string) => OiWatch[];
  /** Contract ids that need prices / OI from the chain (open trades + pending OI checks). */
  followIds: () => string[];
  oiVerdictFor: (contractId: string) => OiWatch | null;
  resetTrades: () => void;
  rebuildModel: () => void;
}

const emptyModel = (): LearnedModel => buildModel([]);

export const useLearnStore = create<LearnState>()(
  persist(
    (set, get) => ({
      trades: [],
      oiWatch: [],
      events: [],
      alertsOn: true,
      setAlertsOn: (on) => set({ alertsOn: on }),
      dismissEvent: (id) => set({ events: get().events.filter((e) => e.id !== id) }),
      model: emptyModel(),
      openTrade: (x) => {
        const open = get().trades.some((t) => t.contractId === x.contractId && t.status === "OPEN");
        if (open) return null;
        const tr = openPaperTrade(x);
        const trades = [tr, ...get().trades].slice(0, MAX_TRADES);
        const ev: PaperEvent = { id: `open|${tr.id}`, type: "open", label: tr.label, entry: tr.entry, exit: null, pct: null, stop: tr.stop, target: tr.target, at: x.now };
        set({ trades, events: [ev, ...get().events].slice(0, 20) });
        return tr;
      },
      updateTrades: (quotes, now, today, nyMinute) => {
        const closed: PaperTrade[] = [];
        const trades = get().trades.map((t) => {
          if (t.status !== "OPEN") return t;
          const q = quotes[t.contractId];
          const n = updatePaperTrade(t, q ? q.bid : null, now, today, nyMinute, q ? q.mid : null);
          if (n.status !== "OPEN") closed.push(n);
          return n;
        });
        if (!closed.length) { set({ trades }); return closed; }
        const evs: PaperEvent[] = closed.map((c) => ({ id: `close|${c.id}`, type: c.status === "WIN" ? "win" : c.status === "LOSS" ? "loss" : "time", label: c.label, entry: c.entry, exit: c.exit, pct: returnPct(c), stop: c.stop, target: c.target, at: now }));
        set({ trades, model: buildModel(trades), events: [...evs, ...get().events].slice(0, 20) });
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
        set({ oiWatch });
        return confirmed;
      },
      followIds: () => [
        ...get().trades.filter((t) => t.status === "OPEN").map((t) => t.contractId),
        ...get().oiWatch.filter((w) => w.verdict === "PENDING").map((w) => w.contractId),
      ],
      oiVerdictFor: (id) => get().oiWatch.find((w) => w.contractId === id && w.verdict !== "PENDING") ?? null,
      resetTrades: () => set({ trades: [], model: emptyModel() }),
      rebuildModel: () => set({ model: buildModel(get().trades) }),
    }),
    {
      name: "oft-learn-v1",
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (s) => ({ trades: s.trades, oiWatch: s.oiWatch, alertsOn: s.alertsOn }),
    },
  ),
);
