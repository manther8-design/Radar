"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";

/** Classic PP + fib k bands — score grows from PP toward R (up) or S (down). */
export default function PivotLevelsPanel({ large = false }: { large?: boolean }) {
  const piv = useAlertStore((s) => s.livePivotLevels);
  const tickSize = useSessionStore((s) => s.tickSize);
  const symbol = useSessionStore((s) => s.symbol);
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
            {piv.leanLabel} {piv.biasScore}%
          </span>
          {piv.dwellBars > 0 && (
            <span className="we-pill warm" title="شموع متتالية على نفس جهة PP">
              ثبات {piv.dwellBars}
            </span>
          )}
        </div>
        <p className="we-summary" dir="rtl">
          {piv.summary}
        </p>
        <div className="we-meter" title="قوة الميل من PP">
          <div style={{ width: `${piv.biasScore}%` }} />
        </div>
        <ul className="we-list">
          <li>
            <span>PP</span>
            <b>{fmt(piv.pp)}</b>
          </li>
          <li>
            <span>تقدّم k</span>
            <b>{(piv.progressK * 100).toFixed(0)}% من المدى</b>
          </li>
          <li>
            <span>H / L / C</span>
            <b>
              {fmt(piv.high)} / {fmt(piv.low)} / {fmt(piv.close)}
            </b>
          </li>
          {piv.resistances.map((r) => (
            <li key={`r-${r.k}`}>
              <span>{r.label}</span>
              <b>{fmt(r.level)}</b>
            </li>
          ))}
          {piv.supports.map((s) => (
            <li key={`s-${s.k}`}>
              <span>{s.label}</span>
              <b>{fmt(s.level)}</b>
            </li>
          ))}
        </ul>
        <p className="we-summary" style={{ opacity: 0.7, fontSize: 12 }}>
          المصدر: {piv.source || "—"} · منطقة {piv.zone}
        </p>
      </div>
    </Panel>
  );
}
