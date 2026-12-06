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
  const decided = Math.max(odds.upProb, odds.downProb) >= 50;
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

        {decided ? (
          <div className="trend-odds-bars" dir="rtl">
            {([["صعود", "up", odds.upProb], ["هبوط", "down", odds.downProb], ["تذبذب", "chop", odds.chopProb]] as const).map(([l, c, v]) => (
              <div key={c} className="trend-odds-row">
                <span>{l}</span>
                <strong className={c}><bdi>{v}%</bdi></strong>
                <div className="trend-odds-track">
                  <i className={c} style={{ width: `${v}%` }} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="trend-odds-compact" title="لا يوجد ميل واضح — تظهر الأشرطة الكاملة عندما يتجاوز أحد الاتجاهين 50%">
            <div className="trend-odds-stack" dir="ltr">
              <i className="down" style={{ width: `${odds.downProb}%` }} />
              <i className="chop" style={{ width: `${odds.chopProb}%` }} />
              <i className="up" style={{ width: `${odds.upProb}%` }} />
            </div>
            <small>
              <span className="up">صعود <bdi>{odds.upProb}%</bdi></span> · <span className="down">هبوط <bdi>{odds.downProb}%</bdi></span> · تذبذب <bdi>{odds.chopProb}%</bdi>
            </small>
          </div>
        )}

        <div className="we-meter" title="ثقة الميل">
          <div style={{ width: `${odds.confidence}%` }} />
        </div>
        <p className="we-summary" style={{ opacity: 0.75, fontSize: 12 }} dir="rtl">
          ثقة <bdi>{odds.confidence}%</bdi> · فرق <bdi>{`${odds.edge > 0 ? "+" : ""}${odds.edge}`}</bdi> · أصوات صعود <bdi>{odds.votesUp}</bdi> / هبوط <bdi>{odds.votesDown}</bdi>
        </p>
        {localStats.length > 0 && (
          <details className="we-summary we-history" dir="rtl" title="معدلات من سجل الإشارات المحلي؛ ليست احتمالات مضمونة. الحد الأدنى يستخدم نطاق Wilson 95%">
            <summary>أداء المحركات من سجل الإشارات</summary>
            <div className="engine-history-rows">
              {localStats.filter((row) => row.hitRate != null).sort((a, b) => b.tries - a.tries).slice(0, 3).map((row) => (
                <div key={row.source} className="engine-history-row">
                  <span>{row.source}</span>
                  <b><bdi>{Math.round((row.hitRate ?? 0) * 100)}%</bdi></b>
                  <small><bdi>{row.wins}/{row.wins + row.losses}</bdi> · حد Wilson <bdi>{row.confidenceLower == null ? "—" : `${Math.round(row.confidenceLower * 100)}%`}</bdi></small>
                </div>
              ))}
            </div>
          </details>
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
