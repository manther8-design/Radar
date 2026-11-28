"use client";

import { useEffect, useRef } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useAlertStore } from "@/lib/store/alertStore";
import { WARMUP_NOTIFY_AT, WARMUP_TARGET } from "@/lib/store/watchBoardStore";
import { notify, playChime, unlockAudio } from "@/lib/alerts/delivery";

/**
 * Toast + chime when the active symbol's candle history reaches 30/60.
 * Fires once per symbol until the session resets below the threshold.
 */
export function useWarmupNotify() {
  const symbol = useSessionStore((s) => s.symbol);
  const candleCount = useSessionStore((s) => s.candles.length);
  const fired = useRef<string>("");

  useEffect(() => {
    fired.current = "";
  }, [symbol]);

  useEffect(() => {
    if (candleCount < WARMUP_NOTIFY_AT) {
      if (candleCount < WARMUP_NOTIFY_AT - 2) fired.current = "";
      return;
    }
    const key = `${symbol}:30`;
    if (fired.current === key) return;
    fired.current = key;

    const settings = useAlertStore.getState().settings;
    if (settings.rules.warmup === false) return; // default on when undefined after merge

    unlockAudio();
    playChime("warn");
    const body = `${symbol} وصل ${candleCount}/${WARMUP_TARGET} — جاهزية المحركات في منتصف الطريق`;
    useAlertStore.getState().push([
      {
        id: `warmup-live-${symbol}-${Date.now()}`,
        rule: "warmup",
        time: Date.now(),
        title: `${symbol} · تسخين ${WARMUP_NOTIFY_AT}/${WARMUP_TARGET}`,
        headline: "تسخين 30/60",
        figure: `${Math.min(candleCount, WARMUP_TARGET)}/${WARMUP_TARGET}`,
        body,
        tone: "warn",
        symbol,
        replay: false,
      },
    ]);
    if (settings.notifications) {
      notify(`${symbol} تسخين`, body, `warmup-live-${symbol}`, !settings.sound);
    }
  }, [candleCount, symbol]);
}
