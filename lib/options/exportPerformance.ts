/**
 * Export everything needed to review performance offline: paper trades (with
 * features and price paths), next-day OI checks, the learned model summary,
 * applied exit rules, the learning journal, the board archive and settings.
 * Plus a flat CSV of trades for spreadsheets.
 */
import type { PaperTrade } from "./paperSim";
import { returnPct, betStats } from "./paperSim";
import type { OiWatch } from "./oiConfirm";
import type { LearnedModel } from "./learning";
import type { ExitParams } from "./tuning";

export const EXPORT_VERSION = 1;

export function buildExport(x: {
  appVersion: string; trades: PaperTrade[]; oiWatch: OiWatch[]; model: LearnedModel; exitParams: Record<string, ExitParams>;
  journal: Array<{ at: number; text: string }>; boardArchive: unknown; settings: Record<string, unknown>; now: number;
}) {
  return {
    kind: "stock-order-flow-performance", exportVersion: EXPORT_VERSION, appVersion: x.appVersion, exportedAt: new Date(x.now).toISOString(),
    settings: x.settings,
    summary: {
      goTrades: x.trades.filter((t) => (t.source ?? "go") === "go").length,
      boardShadowTrades: x.trades.filter((t) => t.source === "board").length,
      closedGo: x.trades.filter((t) => (t.source ?? "go") === "go" && t.status !== "OPEN").length,
      modelReady: x.model.ready, baseWinRate: x.model.baseWinRate,
      independentBetsGo: betStats(x.trades.filter((t) => (t.source ?? "go") === "go" && t.status !== "OPEN")),
      callPutBalance: {
        go: { calls: x.trades.filter((t) => (t.source ?? "go") === "go" && t.features?.right === "call").length, puts: x.trades.filter((t) => (t.source ?? "go") === "go" && t.features?.right === "put").length },
        board: { calls: x.trades.filter((t) => t.source === "board" && t.features?.right === "call").length, puts: x.trades.filter((t) => t.source === "board" && t.features?.right === "put").length },
      },
    },
    model: { ready: x.model.ready, total: x.model.total, baseWinRate: x.model.baseWinRate, calibration: x.model.calibration, checkWeights: x.model.checkWeights, blocks: x.model.blocks, lifts: x.model.lifts },
    exitParams: x.exitParams,
    journal: x.journal,
    trades: x.trades,
    oiWatch: x.oiWatch,
    boardArchive: x.boardArchive,
  };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function tradesCsv(trades: PaperTrade[]): string {
  const head = ["source", "label", "contractId", "status", "entryDate", "entryAtISO", "entry", "stop", "target", "exit", "exitAtISO", "returnPct", "maxBid", "minBid", "lastBid",
    "conviction", "okCount", "dayType", "session", "hour", "right", "underlying", "dteBucket", "premiumBucket", "passedChecks", "oiConfirmed", "buyShareEstimated", "pathPoints"];
  const rows = trades.map((t) => [
    t.source ?? "go", t.label, t.contractId, t.status, t.entryDate, new Date(t.entryAt).toISOString(), t.entry, t.stop, t.target, t.exit, t.exitAt ? new Date(t.exitAt).toISOString() : "",
    returnPct(t)?.toFixed(2) ?? "", t.maxBid, t.minBid ?? "", t.lastBid ?? "",
    t.features.conviction, t.features.okCount, t.features.dayType, t.features.session, t.features.hour, t.features.right, t.features.underlying, t.features.dteBucket, t.features.premiumBucket,
    t.features.passed.join("|"), t.features.oiConfirmed, t.features.buyShareEstimated, t.path?.length ?? 0,
  ].map(csvCell).join(","));
  return "﻿" + [head.join(","), ...rows].join("\n"); // BOM so Excel reads UTF-8 (Arabic labels)
}

export function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
