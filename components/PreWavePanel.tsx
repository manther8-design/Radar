"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";

export default function PreWavePanel({ large = false }: { large?: boolean }) {
  const pre = useAlertStore((s) => s.livePreWave);
  const tickSize = useSessionStore((s) => s.tickSize);
  const symbol = useSessionStore((s) => s.symbol);
  const px = pre.entryZone ? (pre.entryZone.from + pre.entryZone.to) / 2 : null;
  const decimals = priceDecimals(tickSize, px ?? 0);
  const fmt = (v: number | null | undefined) =>
    v == null || !Number.isFinite(v) ? "—" : formatPriceValue(v, decimals);
  const sideClass =
    pre.side === "buy" ? "side-buy" : pre.side === "sell" ? "side-sell" : "side-none";

  return (
    <Panel
      title="Pre-Wave Sniper"
      icon={<Icon.Pulse />}
      subtitle={`${symbol} · قبل انطلاق الموجة`}
      className={`pre-wave-panel ${sideClass}${pre.armed ? " is-armed" : ""}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body">
        <div className="we-hero">
          <span className={`we-pill ${pre.armed ? "hot" : pre.readiness >= 40 ? "warm" : ""}`}>
            {pre.label}
          </span>
          {pre.armed && <span className="we-armed">مسلّح</span>}
        </div>
        <p className="we-summary">{pre.summary}</p>
        <div className="we-meter">
          <div style={{ width: `${pre.readiness}%` }} />
        </div>
        <ul className="we-list">
          <li>
            <span>دخول</span>
            <b>{pre.entryZone ? `${fmt(pre.entryZone.from)}–${fmt(pre.entryZone.to)}` : "—"}</b>
          </li>
          <li>
            <span>إبطال</span>
            <b>{fmt(pre.invalidation)}</b>
          </li>
        </ul>
        <ul className="we-factors">
          {pre.factors.map((f) => (
            <li key={f.id}>
              <span>
                {f.label}
                <small>{f.detail}</small>
              </span>
              <b>+{f.weight}</b>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
