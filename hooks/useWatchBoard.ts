"use client";

import { useEffect, useRef, useState } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useWatchBoardStore, WARMUP_NOTIFY_AT, WARMUP_TARGET } from "@/lib/store/watchBoardStore";
import { useAlertStore } from "@/lib/store/alertStore";
import { useRadar40Store } from "@/lib/store/radar40Store";
import { useWatchdogStore } from "@/lib/store/watchdogStore";
import {
  analyzeWatchBars,
  emptyWatchCard,
  parseYahooChart,
  yahooParamsForTf,
  type WatchCardState,
} from "@/lib/engine/watchSnapshot";
import { notify, playChime, unlockAudio } from "@/lib/alerts/delivery";

const REFRESH_MS = 30_000;
const WATCH_CACHE_KEY = "oft-watch-board-cards-v6";

function readWatchCache(tf: string): WatchCardState[] | null {
  try {
    const raw = sessionStorage.getItem(WATCH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { tf: string; at: number; cards: WatchCardState[] };
    if (parsed.tf !== tf) return null;
    if (Date.now() - parsed.at > 10 * 60_000) return null;
    return parsed.cards;
  } catch {
    return null;
  }
}

function writeWatchCache(tf: string, cards: WatchCardState[]) {
  try {
    sessionStorage.setItem(
      WATCH_CACHE_KEY,
      JSON.stringify({ tf, at: Date.now(), cards }),
    );
  } catch {
    // ignore
  }
}

async function fetchCard(
  symbol: string,
  interval: string,
  range: string,
  barMs: number,
  signal: AbortSignal,
): Promise<WatchCardState> {
  const url = `/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const t0 = performance.now();
  const res = await fetch(url, { signal, cache: "no-store" });
  const latencyMs = Math.round(performance.now() - t0);
  if (!res.ok) {
    useWatchdogStore.getState().recordFetch("yahoo", symbol, false, latencyMs, `Yahoo HTTP ${res.status}`);
    throw new Error(`Yahoo ${res.status}`);
  }
  const json = (await res.json()) as unknown;
  const { bars, price, previousClose, changePct, session, priceAt } = parseYahooChart(json);
  if (!bars.length) {
    useWatchdogStore.getState().recordFetch("yahoo", symbol, false, latencyMs, "Empty bars");
    throw new Error("No bars");
  }
  useWatchdogStore.getState().recordFetch("yahoo", symbol, true, latencyMs);
  const { weights, symbolState } = useRadar40Store.getState();
  const recentErrs = useWatchdogStore.getState().recentResults.filter((x) => !x).length;
  const card = analyzeWatchBars(symbol, bars, {
    price,
    previousClose,
    changePct,
    barMs,
    weights,
    prevAlertState: symbolState[symbol]?.state ?? null,
    latencyMs,
    provider: "yahoo-ohlcv",
    recentErrorCount: recentErrs,
  });
  const out: WatchCardState = { ...card, session, priceAt: priceAt ?? null };
  // Daily/hourly bars don't carry pre/post prints and can lag; fetch the
  // latest 1-minute print (incl. extended hours) for the displayed price.
  if (interval !== "1m" && (priceAt == null || Date.now() - priceAt > 2 * 60_000)) {
    try {
      const r = await fetch(`/api/yahoo/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`, { signal, cache: "no-store" });
      if (r.ok) {
        const live = parseYahooChart(await r.json());
        if (live.price != null && live.priceAt != null && live.priceAt > (priceAt ?? 0)) {
          out.price = live.price;
          out.changePct = live.changePct ?? out.changePct;
          out.session = live.session;
          out.priceAt = live.priceAt;
        }
      }
    } catch { /* keep bar price */ }
  }
  return out;
}

/** Poll Yahoo for the 20-slot watch board and score each symbol. */
export function useWatchBoard(): {
  cards: WatchCardState[];
  refreshing: boolean;
  refresh: () => void;
} {
  const symbols = useWatchBoardStore((s) => s.symbols);
  const timeframe = useSessionStore((s) => s.timeframe);
  // Same first render on server and client (hydration); the session cache is applied after mount.
  const [cards, setCards] = useState<WatchCardState[]>(() => symbols.map((sym) => emptyWatchCard(sym)));
  useEffect(() => {
    const cached = readWatchCache(timeframe);
    if (!cached?.length) return;
    setCards((prev) => prev.map((c) => (c.status === "ready" ? c : (cached.find((x) => x.symbol === c.symbol && x.status === "ready") ?? c))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const [tick, setTick] = useState(0);
  const notifiedWarmup = useRef<Set<string>>(new Set());

  useEffect(() => {
    setCards((prev) =>
      symbols.map((sym) => prev.find((c) => c.symbol === sym) ?? emptyWatchCard(sym)),
    );
    notifiedWarmup.current = new Set(
      [...notifiedWarmup.current].filter((k) => symbols.includes(k.split(":")[0]!)),
    );
  }, [symbols]);

  useEffect(() => {
    const controller = new AbortController();
    const { interval, range, barMs } = yahooParamsForTf(timeframe);
    setRefreshing(true);
    setCards((prev) =>
      symbols.map((sym) => {
        const old = prev.find((c) => c.symbol === sym);
        return old ? { ...old, status: old.status === "ready" ? "ready" : "loading" } : { ...emptyWatchCard(sym), status: "loading" };
      }),
    );

    void (async () => {
      const results = await Promise.all(
        symbols.map(async (sym) => {
          try {
            return await fetchCard(sym, interval, range, barMs, controller.signal);
          } catch (e) {
            if (controller.signal.aborted) return emptyWatchCard(sym);
            return {
              ...emptyWatchCard(sym),
              status: "error" as const,
              error: e instanceof Error ? e.message : String(e),
              summary: "تعذّر التحميل",
              updatedAt: Date.now(),
            };
          }
        }),
      );
      if (controller.signal.aborted) return;
      setCards(results);
      writeWatchCache(timeframe, results);
      setRefreshing(false);

      // Phase 7 & 9: Evaluate smart state-transition alerts & log to Signal Ledger
      const readyItems = results
        .filter((c): c is WatchCardState & { price: number; radar40: NonNullable<WatchCardState["radar40"]> } =>
          c.status === "ready" && c.price != null && c.radar40 != null,
        )
        .map((c) => ({ symbol: c.symbol, price: c.price, report: c.radar40 }));
      const newSmartAlerts = useRadar40Store.getState().evaluateBatch(readyItems);
      const alertSettings = useAlertStore.getState().settings;
      if (newSmartAlerts.length) {
        const mapped = newSmartAlerts
          .filter((a) => a.state !== "WATCH")
          .slice(0, 4)
          .map((a) => ({
            id: a.id,
            rule: "tradeSignal" as const,
            time: a.ts,
            title: `${a.symbol} · ${a.titleAr}`,
            headline: a.titleEn,
            figure: `${a.score}/100 · ${a.timing}`,
            body: `${a.symbol} ($${a.price.toFixed(2)}) — ${a.titleAr} · ${a.reasonAr}`,
            tone: (a.state === "RISK" || a.state === "EXIT_CANCEL" ? "sell" : "buy") as "buy" | "sell",
            symbol: a.symbol,
            replay: false,
          }));
        if (mapped.length) {
          useAlertStore.getState().push(mapped);
          unlockAudio();
          playChime(mapped[0]!.tone);
          if (alertSettings.notifications) {
            notify(mapped[0]!.title, mapped[0]!.body, mapped[0]!.id, !alertSettings.sound);
          }
        }
      }

      // Notify when a symbol crosses 30/60 warmup bars
      const settings = useAlertStore.getState().settings;
      for (const card of results) {
        if (card.barCount < WARMUP_NOTIFY_AT) continue;
        const key = `${card.symbol}:30`;
        if (notifiedWarmup.current.has(key)) continue;
        notifiedWarmup.current.add(key);
        unlockAudio();
        playChime("warn");
        const body = `${card.symbol} وصل ${card.barCount}/${WARMUP_TARGET} شمعة — نصف التسخين`;
        useAlertStore.getState().push([
          {
            id: `warmup-${card.symbol}-${Date.now()}`,
            rule: "warmup",
            time: Date.now(),
            title: `${card.symbol} · تسخين ${WARMUP_NOTIFY_AT}/${WARMUP_TARGET}`,
            headline: "تسخين منتصف الطريق",
            figure: `${card.barCount}/${WARMUP_TARGET}`,
            body,
            tone: "warn",
            symbol: card.symbol,
            replay: false,
          },
        ]);
        if (settings.notifications) notify(`${card.symbol} تسخين`, body, `warmup-${card.symbol}`, !settings.sound);
      }
    })();

    return () => controller.abort();
  }, [symbols, timeframe, tick]);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  return {
    cards,
    refreshing,
    refresh: () => setTick((t) => t + 1),
  };
}
