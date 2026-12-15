"use client";
/**
 * v4.24: is my data safe? Shows when the trades file was last saved, how many trades it holds,
 * and when the last weekly automatic export was written (data/exports).
 */
import * as React from "react";
import { fileSaveStatus } from "@/lib/store/fileStorage";
import { useLearnStore } from "@/lib/store/learnStore";
import { useTopBoardStore } from "@/lib/store/topBoardStore";
import { useOptionsHunterStore } from "@/lib/store/optionsHunterStore";
import { buildExport } from "@/lib/options/exportPerformance";
import pkg from "@/package.json";

const KEY = "oft-learn-v1";
const EXPORT_AT = "sof-auto-export-at";
const WEEK = 7 * 86_400_000;

/** Write a full performance export to data/exports once a week (kept on disk by the server). */
async function weeklyExport(): Promise<void> {
  try {
    const last = Number(localStorage.getItem(EXPORT_AT)) || 0;
    if (Date.now() - last < WEEK) return;
    const ls = useLearnStore.getState();
    if (!ls.trades.length) return;
    const tb = useTopBoardStore.getState(), hs = useOptionsHunterStore.getState();
    const data = buildExport({
      appVersion: (pkg as { version?: string }).version ?? "", trades: ls.trades, oiWatch: ls.oiWatch, model: ls.model, exitParams: ls.exitParams, journal: ls.journal, now: Date.now(),
      boardArchive: { today: tb.board.date, entries: tb.board.entries.length, archive: tb.board.archive },
      settings: { topN: tb.topN, maxPremium: tb.maxPremium, riskDollars: tb.riskDollars, diversify: tb.diversify, autoBlock: ls.autoBlock, watchlist: hs.watchlist, premiumRange: [hs.premiumMin, hs.premiumMax], dte: [hs.dteMin, hs.dteMax], mode: hs.mode },
    });
    const r = await fetch("/api/storage/export", { method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json" } });
    if (r.ok) localStorage.setItem(EXPORT_AT, String(Date.now()));
  } catch { /* try again next load */ }
}

export function SaveStatusChip() {
  const [, tick] = React.useState(0);
  const trades = useLearnStore((s) => s.trades.length);
  React.useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 3_000);
    const t = setTimeout(() => void weeklyExport(), 60_000); // after the stores have loaded
    return () => { clearInterval(id); clearTimeout(t); };
  }, []);
  const st = fileSaveStatus.get(KEY);
  let lastExport = 0;
  try { lastExport = Number(localStorage.getItem(EXPORT_AT)) || 0; } catch { /* ignore */ }
  const ago = st ? Math.max(0, Math.round((Date.now() - st.at) / 1000)) : null;
  const agoTxt = ago === null ? "لم يُحفظ بعد في هذه الجلسة" : ago < 60 ? `قبل ${ago} ث` : ago < 3600 ? `قبل ${Math.round(ago / 60)} د` : `قبل ${Math.round(ago / 3600)} س`;
  const bad = st && !st.ok;
  const title = `الصفقات محفوظة في data/${KEY}.json${st?.error ? ` — آخر خطأ: ${st.error}` : ""}\nآخر تصدير أسبوعي تلقائي: ${lastExport ? new Date(lastExport).toLocaleDateString("en-GB") : "لم يتم بعد"} (data/exports)`;
  return (
    <span className={`cor-badge ${bad ? "cor-badge-warn" : ""}`} title={title}>
      {bad ? "⚠ فشل الحفظ" : "💾 محفوظ"} · {agoTxt} · <b className="num">{trades}</b> صفقة
    </span>
  );
}
