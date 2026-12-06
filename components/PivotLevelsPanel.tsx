"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";
import type { PivotLevelsState } from "@/lib/engine/pivotLevels";

type Rung = { label: string; level: number; kind: "r" | "pp" | "s" | "px" };

/** Vertical level ladder (R above, S below) with the live price slotted in place. */
function PivotLadder({ piv, price, fmt }: { piv: PivotLevelsState; price: number | null; fmt: (v: number | null | undefined) => string }) {
  if (!(piv.pp > 0)) return null;
  const rungs: Rung[] = [
    ...piv.resistances.map((r) => ({ label: r.label, level: r.level, kind: "r" as const })),
    { label: "PP", level: piv.pp, kind: "pp" as const },
    ...piv.supports.map((x) => ({ label: x.label, level: x.level, kind: "s" as const })),
  ].filter((r) => r.level > 0).sort((a, b) => b.level - a.level);
  if (price && price > 0) {
    const i = rungs.findIndex((r) => r.level < price);
    rungs.splice(i === -1 ? rungs.length : i, 0, { label: "السعر الآن", level: price, kind: "px" });
  }
  return (
    <ol className="pv-ladder">
      {rungs.map((r) => (
        <li key={`${r.kind}-${r.label}`} className={`pv-${r.kind}`}>
          <span>{r.label}</span>
          <i aria-hidden />
          <b dir="ltr">{fmt(r.level)}</b>
        </li>
      ))}
    </ol>
  );
}

/** Classic PP + fib k bands — score grows from PP toward R (up) or S (down). */
export default function PivotLevelsPanel({ large = false }: { large?: boolean }) {
  const piv = useAlertStore((s) => s.livePivotLevels);
  const tickSize = useSessionStore((s) => s.tickSize);
  const symbol = useSessionStore((s) => s.symbol);
  const price = useSessionStore((s) => s.ticker?.price ?? s.session?.last ?? null);
  const decimals = priceDecimals(tickSize, piv.pp || 0);
  const fmt = (v: number | null | undefined) =>
    v == null || !Number.isFinite(v) || v === 0 ? "—" : formatPriceValue(v, decimals);
  const sideClass =
    piv.bias === "buy" ? "side-buy" : piv.bias === "sell" ? "side-sell" : "side-none";

  return (
    <Panel
      title="Pivot S/R"
      icon={<Icon.Crosshair />}
      subtitle={`${symbol} · من PP نحو R/S · k=0.386/0.5/0.618`}
      className={`pivot-levels-panel ${sideClass}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body">
        <div className="we-hero">
          <span className={`we-pill ${piv.biasScore >= 60 ? "hot" : piv.biasScore >= 35 ? "warm" : ""}`}>
            {piv.leanLabel} <bdi>{piv.biasScore}%</bdi>
          </span>
          {piv.dwellBars > 0 && (
            <span className="we-pill warm" title="شموع متتالية على نفس جهة PP">
              ثبات <bdi>{piv.dwellBars}</bdi>
            </span>
          )}
        </div>
        <p className="we-summary" dir="rtl">
          {piv.summary}
        </p>
        <div className="we-meter" title="قوة الميل من PP">
          <div style={{ width: `${piv.biasScore}%` }} />
        </div>
        <PivotLadder piv={piv} price={price} fmt={fmt} />
        <ul className="we-list">
          <li>
            <span>تقدّم k</span>
            <b><bdi dir="ltr">{(piv.progressK * 100).toFixed(0)}%</bdi> من المدى</b>
          </li>
          <li>
            <span>H / L / C</span>
            <b>
              {fmt(piv.high)} / {fmt(piv.low)} / {fmt(piv.close)}
            </b>
          </li>
        </ul>
        <p className="we-summary" style={{ opacity: 0.7, fontSize: 12 }}>
          المصدر: {piv.source || "—"} · منطقة {piv.zone}
        </p>
      </div>
    </Panel>
  );
}
