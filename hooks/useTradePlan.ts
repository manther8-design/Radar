"use client";

import { useEffect, useRef } from "react";
import { useSessionStoreApi } from "@/lib/session/SessionContext";
import { useAlertStore } from "@/lib/store/alertStore";
import { useTradeStore } from "@/lib/store/tradeStore";
import { averageTrueRange } from "@/lib/engine/analytics";
import { playChime } from "@/lib/alerts/delivery";

/** Keeps the active trade plan in sync with live prints; optional auto-open from swing. */
export function useTradePlan() {
  const store = useSessionStoreApi();
  const lastBias = useRef<"buy" | "sell" | "wait">("wait");
  const lastPrice = useRef<{ symbol: string; price: number } | null>(null);

  useEffect(() => {
    const unsub = store.subscribe((s) => {
      const price = s.ticker?.price ?? s.session?.last ?? null;
      const activePlan = useTradeStore.getState().active;
      // Critical guard: selected-symbol prices must never update a plan for another ticker.
      if (price != null && (lastPrice.current?.symbol !== s.symbol || price !== lastPrice.current.price) && activePlan?.symbol === s.symbol) {
        lastPrice.current = { symbol: s.symbol, price };
        const before = activePlan;
        useTradeStore.getState().tickPrice(price);
        const after = useTradeStore.getState().active;
        // Chime when TP1 moves stop to BE or trade closes
        if (before && after && !before.stopMovedToBe && after.stopMovedToBe) {
          playChime("buy");
        }
        if (before && before.status === "open" && !after) {
          const closed = useTradeStore.getState().history[0];
          playChime(closed?.closeReason === "stop" ? "sell" : "buy");
        }
      }
    });
    return unsub;
  }, [store]);

  // Auto-open from swing signal flips (optional)
  useEffect(() => {
    const id = setInterval(() => {
      const { autoOpenFromSignal, active, openPlan } = useTradeStore.getState();
      if (!autoOpenFromSignal || active) return;
      const { liveSwingSignal: swing, liveArbiter: arb, settings } = useAlertStore.getState();
      // Prefer Wave arbiter when horizon is wave; skip auto-open on unresolved conflict.
      const useWave = settings.signalHorizon === "wave";
      if (useWave && arb.conflict && arb.bias === "wait") return;
      const bias = useWave ? arb.bias : swing.bias;
      const note = useWave
        ? `${arb.source} · ${arb.detail}`
        : swing.reasons.slice(0, 3).join(" · ");
      if (bias === "wait" || bias === lastBias.current) {
        lastBias.current = bias;
        return;
      }
      lastBias.current = bias;
      const s = store.getState();
      const price = s.ticker?.price ?? s.session?.last;
      if (price == null) return;
      const atr = averageTrueRange(s.candles, 14);
      openPlan({
        symbol: s.symbol,
        side: bias,
        entry: price,
        tickSize: s.tickSize,
        atr,
        source: useWave ? "swing" : "swing",
        note,
      });
      playChime(bias);
    }, 800);
    return () => clearInterval(id);
  }, [store]);
}
