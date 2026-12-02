"use client";

import React, { useEffect, useState } from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";
import { engineStatsFromHistory } from "@/lib/engine/signalOutcomes";
import type { EngineStats } from "@/lib/engine/signalOutcomes";

/** Clear up/down/chop probability — anti-flip sticky lean. */
export default function TrendOddsPanel({ large = false }: { large?: boolean }) {
  const odds = useAlertStore((s) => s.liveTrendOdds);
  const gate = useAlertStore((s) => s.liveQualityGate);
  const symbol = useSessionStore((s) => s.symbol);
  const [localStats, setLocalStats] = useState<EngineStats[]>([]);
  useEffect(() => {
    const refresh = () => setLocalStats(engineStatsFromHistory());
    refresh();
    const id = window.setInterval(refresh, 10_000);
    return () => window.clearInterval(id);
  }, []);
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
          {gate.htf.confirm !== "wait" && (
            <span className={`we-pill ${gate.htf.aligned ? "hot" : "warm"}`}>
              HTF {gate.htf.confirm === "buy" ? "صعود" : "هبوط"}
            </span>
          )}
          {gate.vol.block && <span className="we-pill warm">VOL WAIT</span>}
        </div>
        <p className="we-summary" dir="rtl">
          {odds.summary}
        </p>
        {gate.blockDiscretionary && (
          <p className="we-summary" style={{ opacity: 0.8, fontSize: 12 }} dir="rtl">
            بوابة الجودة: {gate.summary}
          </p>
        )}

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
        {localStats.length > 0 && (
          <div className="we-summary" dir="rtl" title="معدلات من سجل الإشارات المحلي؛ ليست احتمالات مضمونة. الحد الأدنى يستخدم نطاق Wilson 95%">
            <strong>أداء المحركات من سجل الإشارات</strong>
            <div className="engine-history-rows">
              {localStats.filter((row) => row.hitRate != null).sort((a, b) => b.tries - a.tries).slice(0, 3).map((row) => (
                <div key={row.source} className="engine-history-row">
                  <span>{row.source}</span>
                  <b>{Math.round((row.hitRate ?? 0) * 100)}%</b>
                  <small>{row.wins}/{row.wins + row.losses} · حد Wilson {row.confidenceLower == null ? "—" : `${Math.round(row.confidenceLower * 100)}%`}</small>
                </div>
              ))}
            </div>
          </div>
        )}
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
