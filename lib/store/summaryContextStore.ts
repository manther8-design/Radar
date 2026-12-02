"use client";

/**
 * Per-symbol context for the Watch Summary (MTF, news, earnings), fetched in
 * a slow staggered loop — one request every few seconds — so 20–40 symbols
 * never burst Yahoo. Values are real API results or null (never estimated).
 */
import { create } from "zustand";
import type { MtfConfluenceReport } from "@/lib/engine/v4/mtfConfluence";
import type { NewsCatalystReport } from "@/lib/engine/v4/newsCatalyst";

interface SymCtx {
  mtf?: { at: number; r: MtfConfluenceReport | null };
  news?: { at: number; r: NewsCatalystReport | null };
  earn?: { at: number; t: number | null };
}

interface SummaryCtxState {
  ctx: Record<string, SymCtx>;
  running: boolean;
  start: (symbols: () => string[]) => void;
  stop: () => void;
  refreshNow: (symbol: string) => void;
}

const TTL = { mtf: 5 * 60_000, news: 15 * 60_000, earn: 6 * 3600_000 };
const STEP_MS = 2_500;
let timer: ReturnType<typeof setTimeout> | null = null;
let cursor = 0;

async function getJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export const useSummaryContextStore = create<SummaryCtxState>((set, get) => {
  /** Picks the single most stale (symbol, kind) pair and fetches it. */
  const step = async (symbols: string[]) => {
    const now = Date.now();
    const ctx = get().ctx;
    let pick: { sym: string; kind: keyof typeof TTL; age: number } | null = null;
    for (let i = 0; i < symbols.length; i++) {
      const sym = symbols[(cursor + i) % symbols.length];
      const c = ctx[sym] ?? {};
      for (const kind of ["mtf", "news", "earn"] as const) {
        const at = c[kind]?.at ?? 0;
        const age = now - at;
        if (age > TTL[kind] && (!pick || age > pick.age)) pick = { sym, kind, age };
      }
    }
    cursor = (cursor + 1) % Math.max(1, symbols.length);
    if (!pick) return;
    const { sym, kind } = pick;
    const enc = encodeURIComponent(sym);
    const next: SymCtx = { ...(get().ctx[sym] ?? {}) };
    if (kind === "mtf") {
      const j = (await getJson(`/api/mtf/${enc}`)) as MtfConfluenceReport | null;
      next.mtf = { at: Date.now(), r: j && Array.isArray(j.frames) ? j : null };
    } else if (kind === "news") {
      const j = (await getJson(`/api/news/${enc}`)) as NewsCatalystReport | null;
      next.news = { at: Date.now(), r: j && Array.isArray(j.items) ? j : null };
    } else {
      const j = (await getJson(`/api/earnings/${enc}`)) as { earningsAt?: number | null } | null;
      next.earn = { at: Date.now(), t: typeof j?.earningsAt === "number" ? j.earningsAt : null };
    }
    set((s) => ({ ctx: { ...s.ctx, [sym]: next } }));
  };

  return {
    ctx: {},
    running: false,
    start: (symbols) => {
      if (get().running) return;
      set({ running: true });
      const loop = async () => {
        if (!get().running) return;
        const list = symbols();
        if (list.length) await step(list);
        timer = setTimeout(() => void loop(), STEP_MS);
      };
      void loop();
    },
    stop: () => {
      if (timer) clearTimeout(timer);
      timer = null;
      set({ running: false });
    },
    refreshNow: (symbol) => set((s) => ({ ctx: { ...s.ctx, [symbol]: {} } })),
  };
});
