"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatPriceValue, priceDecimals } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";

/** 5-phase smart-money liquidity playbook panel. */
export default function SmartMoneyPanel({ large = false, hideStages = false }: { large?: boolean; hideStages?: boolean }) {
  const sm = useAlertStore((s) => s.liveSmartMoney);
  const tickSize = useSessionStore((s) => s.tickSize);
  const symbol = useSessionStore((s) => s.symbol);
  const px = sm.entryZone ? (sm.entryZone.from + sm.entryZone.to) / 2 : null;
  const decimals = priceDecimals(tickSize, px ?? sm.poolLevel ?? 0);
  const fmt = (v: number | null | undefined) =>
    v == null || !Number.isFinite(v) ? "—" : formatPriceValue(v, decimals);
  const sideClass =
    sm.side === "buy" ? "side-buy" : sm.side === "sell" ? "side-sell" : "side-none";

  return (
    <Panel
      title="Smart Money"
      icon={<Icon.Pulse />}
      subtitle={`${symbol} · اتجاه → سيولة → كنس → RSI → MSS`}
      className={`smart-money-panel ${sideClass}${sm.armed ? " is-armed" : ""}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body">
        <div className="we-hero">
          <span className={`we-pill ${sm.armed ? "hot" : sm.readiness >= 40 ? "warm" : ""}`}>
            {sm.label}
          </span>
          {sm.armed && <span className="we-armed">مسلّح</span>}
        </div>

        {!hideStages && <ol className="sm-stages">
          {sm.stages.map((st) => (
            <li
              key={st.id}
              className={`${st.done ? "is-done" : ""} ${st.active ? "is-active" : ""}`}
            >
              <span>{st.label}</span>
              <small>{st.detail}</small>
            </li>
          ))}
        </ol>}

        <p className="we-summary">{sm.summary}</p>
        <div className="we-meter">
          <div style={{ width: `${sm.readiness}%` }} />
        </div>

        <ul className="we-list">
          <li>
            <span>EMA50 / 200</span>
            <b>
              {sm.ema50 == null || sm.ema200 == null
                ? "—"
                : `${fmt(sm.ema50)} / ${fmt(sm.ema200)}`}
            </b>
          </li>
          <li>
            <span>سيولة</span>
            <b>{fmt(sm.poolLevel)}</b>
          </li>
          <li>
            <span>كنس</span>
            <b>{fmt(sm.sweepExtreme)}</b>
          </li>
          <li>
            <span>دخول</span>
            <b>{sm.entryZone ? `${fmt(sm.entryZone.from)}–${fmt(sm.entryZone.to)}` : "—"}</b>
          </li>
          <li>
            <span>وقف</span>
            <b>{fmt(sm.invalidation)}</b>
          </li>
          <li>
            <span>هدف <bdi dir="ltr">1:2+</bdi></span>
            <b>{fmt(sm.takeProfit)}</b>
          </li>
        </ul>
      </div>
    </Panel>
  );
}
