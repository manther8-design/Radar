"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";

export default function CrashCatchPanel({ large = false }: { large?: boolean }) {
  const crash = useAlertStore((s) => s.liveCrashCatch);
  const tickSize = useSessionStore((s) => s.tickSize);
  const symbol = useSessionStore((s) => s.symbol);
  const px = crash.entryZone ? (crash.entryZone.from + crash.entryZone.to) / 2 : null;
  const decimals = priceDecimals(tickSize, px ?? 0);
  const fmt = (v: number | null | undefined) =>
    v == null || !Number.isFinite(v) ? "—" : formatPriceValue(v, decimals);
  const sideClass =
    crash.side === "buy" ? "side-buy" : crash.side === "sell" ? "side-sell" : "side-none";

  return (
    <Panel
      title="Crash Catch"
      icon={<Icon.Flame />}
      subtitle={`${symbol} · سقوط ↑صعود عمودي`}
      className={`crash-catch-panel ${sideClass}${crash.armed ? " is-armed" : ""}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body">
        <div className="we-hero">
          <span className={`we-pill ${crash.armed ? "hot" : crash.risk >= 40 ? "warm" : ""}`}>
            {crash.label}
          </span>
          {crash.armed && (
            <span className="we-armed">{crash.side === "buy" ? "صعود وشيك" : "سقوط وشيك"}</span>
          )}
        </div>
        <div className="we-dual">
          <span className={crash.side === "sell" ? "on" : ""}>سقوط <bdi>{crash.dumpRisk}%</bdi></span>
          <span className={crash.side === "buy" ? "on" : ""}>صعود <bdi>{crash.rocketRisk}%</bdi></span>
        </div>
        <p className="we-summary">{crash.summary}</p>
        <div className="we-meter">
          <div style={{ width: `${crash.risk}%` }} />
        </div>
        <ul className="we-list">
          <li>
            <span>دخول</span>
            <b>{crash.entryZone ? `${fmt(crash.entryZone.from)}–${fmt(crash.entryZone.to)}` : "—"}</b>
          </li>
          <li>
            <span>هدف</span>
            <b>{fmt(crash.dumpTarget)}</b>
          </li>
          <li>
            <span>إبطال</span>
            <b>{fmt(crash.invalidation)}</b>
          </li>
        </ul>
        <ul className="we-factors">
          {crash.factors.map((f) => (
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
