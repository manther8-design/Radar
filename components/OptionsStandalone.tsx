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

export default function OptionsStandalone() {
  const theme = useUIStore((s) => s.theme);
  useEffect(() => {
    void useUIStore.persist.rehydrate();
    void import("@/lib/store/topBoardStore").then((m) => m.useTopBoardStore.persist.rehydrate());
    void import("@/lib/store/learnStore").then(async (m) => { await m.useLearnStore.persist.rehydrate(); m.useLearnStore.getState().rebuildModel(); });
    document.title = "🐋 ماسح الخيارات · stockflow";
  }, []);
  useEffect(() => { applyTheme(theme); }, [theme]);
  return (
    <main className="options-page">
      <CheapOptionsRadar page />
      <PaperLiveDock />
    </main>
  );
}
