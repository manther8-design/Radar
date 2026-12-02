"use client";

import React from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useEquityFlowStore } from "@/lib/store/equityFlowStore";
import { equityFlowScore } from "@/lib/engine/equityTradeFlow";

const fmt = (n: number, d = 2) => (Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: d }) : "—");
const WINDOW_LABEL: Record<number, string> = { 5: "5s", 15: "15s", 30: "30s", 60: "1m", 180: "3m", 300: "5m", 900: "15m" };
const STATE_AR: Record<string, string> = { NONE: "لا يوجد", POTENTIAL: "محتمل", CONFIRMED: "مؤكد" };
const BURST_AR: Record<string, string> = { none: "—", "sudden-activity": "نشاط مفاجئ", "flow-burst": "انفجار تدفق", "buy-burst": "انفجار شراء", "sell-burst": "انفجار بيع" };

export default function EquityTradeFlowPanel() {
  const symbol = useSessionStore((s) => s.symbol.toUpperCase());
  const snapshot = useEquityFlowStore((s) => s.snapshots[symbol]);
  const [showWindows, setShowWindows] = React.useState(false);
  if (!snapshot) {
    return (
      <section className="equity-flow-panel" dir="rtl">
        <header><strong>Live Equity Trade Flow</strong><span className="ef-badge ef-badge-none">NO LIVE DATA</span></header>
        <p className="ef-muted">لا توجد صفقات مستقبلة لـ {symbol}. لا يتم عرض أي قيم حتى تصل صفقات فعلية من المزود.</p>
      </section>
    );
  }
  const s = snapshot;
  const demo = s.dataMode === "demo";
  const acc = s.pressure.accumulation, dist = s.pressure.distribution;
  return (
    <section className={`equity-flow-panel${demo ? " is-demo" : ""}`} dir="rtl">
      <header>
        <strong>Live Equity Trade Flow</strong>
        <span>
          {symbol} · {s.source}{" "}
          <span className={`ef-badge ef-badge-${s.dataConfidence.label.toLowerCase().replace(/\s+/g, "-")}`}>
            DATA CONFIDENCE: {s.dataConfidence.score}/100 · {s.dataConfidence.label}
          </span>
        </span>
      </header>
      {demo && <p className="ef-demo">DEMO MODE — صفقات اصطناعية لاختبار الواجهة فقط. لا تُستخدم للإشارات أو التنبيهات.</p>}
      <div className="ef-grid">
        <div><small>ضغط الشراء (1m)</small><b>{fmt(s.buyRatio)}%</b></div>
        <div><small>Delta (1m)</small><b className={s.delta >= 0 ? "ef-positive" : "ef-negative"}>{fmt(s.delta, 0)}</b></div>
        <div><small>Cumulative Delta</small><b>{fmt(s.cumulativeDelta, 0)}</b></div>
        <div><small>Delta Velocity</small><b>{fmt(s.deltaVelocity)}/ث</b></div>
        <div><small>Volume Multiple</small><b>{s.volumeMultiple > 0 ? `${fmt(s.volumeMultiple)}×` : "يتكون خط الأساس"}</b></div>
        <div><small>سرعة الصفقات</small><b>{fmt(s.tradesPerSecond)}/ث</b></div>
        <div><small>صفقات كبيرة (نسبية)</small><b>{s.largeTradeCount}{s.largeCluster.isCluster ? " · Cluster" : ""}</b></div>
        <div><small>Burst</small><b>{BURST_AR[s.burst]}</b></div>
        <div><small>تجميع</small><b className={acc.state !== "NONE" ? "ef-positive" : ""}>{STATE_AR[acc.state]} · {acc.score}</b></div>
        <div><small>تصريف</small><b className={dist.state !== "NONE" ? "ef-negative" : ""}>{STATE_AR[dist.state]} · {dist.score}</b></div>
        <div><small>امتصاص</small><b>{s.absorptionSide === "none" ? "—" : `${s.absorptionSide === "buy" ? "شرائي" : "بيعي"} · ${s.absorptionScore}`}</b></div>
        <div><small>Flow Score</small><b>{demo ? "—" : equityFlowScore(s)}</b></div>
      </div>
      <div className="ef-footer">
        <span>تغطية الاتجاه: {fmt(s.sideCoveragePct, 0)}%</span>
        <span>Quote-Based: {fmt(s.quoteClassifiedPct, 0)}% · Tick-Based: {fmt(s.tickClassifiedPct, 0)}%</span>
        <span>ثقة التصنيف: {fmt(s.confidence, 0)}%</span>
        <button type="button" className="ef-link" onClick={() => setShowWindows((v: boolean) => !v)}>{showWindows ? "إخفاء النوافذ" : "كل النوافذ الزمنية"}</button>
        <strong className={s.earlyAccumulation && !demo ? "ef-early" : ""}>
          {s.earlyAccumulation && !demo ? "احتمال تجميع مبكر · مراقبة" : "لا توجد إشارة تجميع مبكر"}
        </strong>
      </div>
      {showWindows && (
        <table className="ef-windows">
          <thead><tr><th>Window</th><th>Buy</th><th>Sell</th><th>Delta</th><th>Imb.</th><th>Δ Vel</th><th>Δ Accel</th><th>Trades/s</th><th>Large</th><th>Price %</th></tr></thead>
          <tbody>
            {Object.values(s.windows).map((w) => (
              <tr key={w.windowSec} className={w.warm ? "" : "ef-cold"}>
                <td>{WINDOW_LABEL[w.windowSec] ?? `${w.windowSec}s`}</td>
                <td>{fmt(w.buyVolume, 0)}</td><td>{fmt(w.sellVolume, 0)}</td>
                <td className={w.delta >= 0 ? "ef-positive" : "ef-negative"}>{fmt(w.delta, 0)}</td>
                <td>{fmt(w.imbalance * 100, 0)}%</td><td>{fmt(w.deltaVelocity)}</td><td>{fmt(w.deltaAcceleration, 3)}</td>
                <td>{fmt(w.tradesPerSecond)}</td><td>{w.largeTrades}</td><td>{fmt(w.priceChangePct, 3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {s.dataConfidence.caps.length > 0 && <p className="ef-note">قيود الثقة: {s.dataConfidence.caps.join(" · ")}</p>}
      <p className="ef-note">
        الاتجاه مُقدّر: Quote-Based عند توفر NBBO صالح وحديث، وإلا Tick Rule (ثقة أقل). ليس Aggressor Flag من البورصة.
        {s.dataConfidence.caps.some((c) => c.includes("Single-venue")) ? " التغطية من بورصة واحدة وليست Consolidated SIP." : ""}
      </p>
    </section>
  );
}
