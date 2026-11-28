"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";

/** Clear up/down/chop probability — anti-flip sticky lean. */
export default function TrendOddsPanel({ large = false }: { large?: boolean }) {
  const odds = useAlertStore((s) => s.liveTrendOdds);
  const symbol = useSessionStore((s) => s.symbol);
  const sideClass =
    odds.lean === "up" ? "side-buy" : odds.lean === "down" ? "side-sell" : "side-none";

  return (
    <Panel
      title="احتمال الاتجاه"
      icon={<Icon.Pulse />}
      subtitle={`${symbol} · صعود / هبوط / تذبذب · مضاد للانعكاس`}
      className={`trend-odds-panel ${sideClass}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body">
        <div className="we-hero">
          <span
            className={`we-pill ${
              odds.confidence >= 65 ? "hot" : odds.confidence >= 40 ? "warm" : ""
            }`}
          >
            {odds.leanLabel}
          </span>
          {odds.sticky && <span className="we-pill warm">مثبّت</span>}
        </div>
        <p className="we-summary" dir="rtl">
          {odds.summary}
        </p>

        <div className="trend-odds-bars" dir="rtl">
          <div className="trend-odds-row">
            <span>صعود</span>
            <strong className="up">{odds.upProb}%</strong>
            <div className="trend-odds-track">
              <i className="up" style={{ width: `${odds.upProb}%` }} />
            </div>
          </div>
          <div className="trend-odds-row">
            <span>هبوط</span>
            <strong className="down">{odds.downProb}%</strong>
            <div className="trend-odds-track">
              <i className="down" style={{ width: `${odds.downProb}%` }} />
            </div>
          </div>
          <div className="trend-odds-row">
            <span>تذبذب</span>
            <strong className="chop">{odds.chopProb}%</strong>
            <div className="trend-odds-track">
              <i className="chop" style={{ width: `${odds.chopProb}%` }} />
            </div>
          </div>
        </div>

        <div className="we-meter" title="ثقة الميل">
          <div style={{ width: `${odds.confidence}%` }} />
        </div>
        <p className="we-summary" style={{ opacity: 0.75, fontSize: 12 }} dir="rtl">
          ثقة {odds.confidence}% · فرق {odds.edge > 0 ? "+" : ""}
          {odds.edge} · أصوات صعود {odds.votesUp} / هبوط {odds.votesDown}
        </p>
        {odds.factors.length > 0 && (
          <ul className="we-factors">
            {odds.factors.slice(0, 5).map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
