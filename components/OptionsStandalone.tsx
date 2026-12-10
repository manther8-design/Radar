"use client";
/**
 * The options radar on its own page (/options), opened in a new browser tab from
 * the "ماسح الخيارات" button — the main terminal tab keeps running untouched.
 */
import React, { useEffect } from "react";
import CheapOptionsRadar from "@/components/CheapOptionsRadar";
import { PaperLiveDock } from "@/components/PaperLiveDock";
import { useUIStore } from "@/lib/store/uiStore";
import { applyTheme } from "@/lib/theme";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import { underlyingHeat } from "@/lib/options/heat";
import { publishHunterShare } from "@/lib/store/hunterShare";

export default function OptionsStandalone() {
  const theme = useUIStore((s) => s.theme);
  useEffect(() => {
    void useUIStore.persist.rehydrate();
    void import("@/lib/store/topBoardStore").then((m) => m.useTopBoardStore.persist.rehydrate());
    void import("@/lib/store/learnStore").then(async (m) => { await m.useLearnStore.persist.rehydrate(); m.useLearnStore.getState().rebuildModel(); });
    document.title = "🐋 ماسح الخيارات · stockflow";
  }, []);
  useEffect(() => { applyTheme(theme); }, [theme]);
  // Share a small per-underlying summary with the main tab (Watch 20 "options" column), ≤ every 5 s.
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const send = () => {
      last = Date.now();
      const s = useOptionsHunterStore.getState();
      publishHunterShare({ at: last, heat: underlyingHeat(s.snapshot?.rows ?? [], s.underlyingFlows), flows: s.underlyingFlows });
    };
    const unsub = useOptionsHunterStore.subscribe((s, p) => {
      if (s.snapshot === p.snapshot && s.underlyingFlows === p.underlyingFlows) return;
      const wait = 5_000 - (Date.now() - last);
      if (wait <= 0) send();
      else if (!timer) timer = setTimeout(() => { timer = null; send(); }, wait);
    });
    return () => { unsub(); if (timer) clearTimeout(timer); };
  }, []);
  return (
    <main className="options-page">
      <CheapOptionsRadar page />
      <PaperLiveDock />
    </main>
  );
}
