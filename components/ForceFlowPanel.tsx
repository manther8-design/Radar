"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";

function usd(n: number): string {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

/** Liquidation cascade + OI divergence — spot uses tape/CVD proxies. */
export default function ForceFlowPanel({ large = false }: { large?: boolean }) {
  const force = useAlertStore((s) => s.liveForceFlow);
  const symbol = useSessionStore((s) => s.symbol);
  const marketType = useSessionStore((s) => s.marketType);
  const isStocks = marketType === "stocks";
  const spot = marketType !== "perpetual" || force.spotProxy;
  const sideClass =
    force.side === "buy" ? "side-buy" : force.side === "sell" ? "side-sell" : "side-none";

  return (
    <Panel
      title="Force Flow"
      icon={<Icon.Flame />}
      subtitle={
        isStocks
          ? `${symbol} · تدفق أسهم (بدون تصفية/تمويل)`
          : spot
            ? `${symbol} · شريط + CVD (سبوت)`
            : `${symbol} · تصفية + OI`
      }
      className={`force-flow-panel ${sideClass}${force.armed ? " is-armed" : ""}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body" dir="rtl">
        <div className="we-hero">
          <span className={`we-pill ${force.armed ? "hot" : force.score >= 28 ? "warm" : ""}`}>
            {isStocks && force.score === 0 ? "غير مفعّل للأسهم (مخصص للكريبتو)" : force.label}
          </span>
          {force.armed && (
            <span className="we-armed">{force.side === "buy" ? "سكويز" : "كاشيد"}</span>
          )}
          {spot && <span className="we-pill warm">{isStocks ? "أسهم" : "سبوت"}</span>}
        </div>
        {!spot ? (
          <div className="we-dual">
            <span className={force.side === "sell" && force.longLiqUsd > 0 ? "on" : ""}>
              لونق {usd(force.longLiqUsd)}
            </span>
            <span className={force.side === "buy" && force.shortLiqUsd > 0 ? "on" : ""}>
              شورت {usd(force.shortLiqUsd)}
            </span>
          </div>
        ) : (
          <div className="we-dual">
            <span className={force.side === "sell" ? "on" : ""}>بيع عدواني</span>
            <span className={force.side === "buy" ? "on" : ""}>شراء عدواني</span>
          </div>
        )}
        <p className="we-summary">
          {isStocks && force.factors.length === 0
            ? "الأسهم لا تملك تصفية عقود دائمة أو معدل تمويل — اعتمد على رادار 4.0 وTime & Sales."
            : force.summary}
        </p>
        <div className="we-meter">
          <div style={{ width: `${force.score}%` }} />
        </div>
        <ul className="we-list">
          <li>
            <span>{spot ? "CVD بديل OI" : "OI 5د"}</span>
            <b>
              {force.oiChangePct == null
                ? spot
                  ? "شريط حي"
                  : "—"
                : `${force.oiChangePct >= 0 ? "+" : ""}${force.oiChangePct.toFixed(2)}%`}
            </b>
          </li>
          <li>
            <span>تمويل</span>
            <b>{spot ? "غير متاح" : force.fundingBps == null ? "—" : `${force.fundingBps.toFixed(1)} bps`}</b>
          </li>
        </ul>
        <ul className="we-factors">
          {force.factors.length === 0 && (
            <li className="cc-empty">
              {spot ? "بانتظار ضغط شريط/CVD…" : "لا عوامل بعد"}
            </li>
          )}
          {force.factors.map((f) => (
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
