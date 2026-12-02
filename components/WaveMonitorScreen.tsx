"use client";

import React from "react";
import PreWavePanel from "@/components/PreWavePanel";
import CrashCatchPanel from "@/components/CrashCatchPanel";
import WaveVisionPanel from "@/components/WaveVisionPanel";
import ForceFlowPanel from "@/components/ForceFlowPanel";
import SmartMoneyPanel from "@/components/SmartMoneyPanel";
import PivotLevelsPanel from "@/components/PivotLevelsPanel";
import TrendOddsPanel from "@/components/TrendOddsPanel";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { Icon } from "@/components/ui/Icons";

/** Full-bleed wave command center. */
export default function WaveMonitorScreen({
  footprintOpen = false,
  onToggleFootprint,
}: {
  footprintOpen?: boolean;
  onToggleFootprint?: () => void;
}) {
  const symbol = useSessionStore((s) => s.symbol);
  const timeframe = useSessionStore((s) => s.timeframe);
  const marketType = useSessionStore((s) => s.marketType);
  const candleCount = useSessionStore((s) => s.candles.length);
  const pre = useAlertStore((s) => s.livePreWave);
  const crash = useAlertStore((s) => s.liveCrashCatch);
  const vision = useAlertStore((s) => s.liveWaveVision);
  const force = useAlertStore((s) => s.liveForceFlow);
  const smart = useAlertStore((s) => s.liveSmartMoney);
  const piv = useAlertStore((s) => s.livePivotLevels);
  const arb = useAlertStore((s) => s.liveArbiter);
  const odds = useAlertStore((s) => s.liveTrendOdds);
  const gate = useAlertStore((s) => s.liveQualityGate);
  const waveFullscreen = useUIStore((s) => s.waveFullscreen);
  const setWaveFullscreen = useUIStore((s) => s.setWaveFullscreen);
  const setToolProfile = useUIStore((s) => s.setToolProfile);

  const biasAr =
    vision.bias === "bullish" ? "صاعد" : vision.bias === "bearish" ? "هابط" : "عرضي";
  const armed = pre.armed || crash.armed || force.armed || smart.armed;
  const warming = candleCount < 60;
  const enginesQuiet =
    pre.readiness === 0 &&
    crash.risk === 0 &&
    force.score === 0 &&
    vision.biasScore === 0 &&
    smart.readiness === 0;

  return (
    <section
      className={`wave-monitor-screen${waveFullscreen ? " is-full" : ""}${armed ? " is-armed" : ""}`}
      aria-label="Wave monitor fullscreen"
    >
      <header className="wave-monitor-bar">
        <div className="wave-monitor-title">
          <Icon.Pulse />
          <strong>مراقبة الموجة</strong>
          <span className="wave-monitor-sym">{symbol}</span>
          <em className="wm-chip">{timeframe}</em>
          {warming && (
            <em className="wm-chip warm" title="جاري تحميل تاريخ الشموع للمحركات">
              تسخين {candleCount}/60
            </em>
          )}
          {!warming && enginesQuiet && marketType === "spot" && (
            <em className="wm-chip" title="سبوت بلا تصفية — Force يعتمد على الشريط">
              سبوت · شريط
            </em>
          )}
          <em
            className={`wm-chip ${smart.armed ? "armed" : ""} ${
              smart.side !== "none" ? `side-${smart.side}` : ""
            }`}
          >
            SM {smart.readiness}%
          </em>
          <em
            className={`wm-chip ${
              odds.lean === "up" ? "side-buy" : odds.lean === "down" ? "side-sell" : ""
            }${odds.confidence >= 55 ? " armed" : ""}`}
            title={odds.summary}
          >
            {odds.lean === "up"
              ? `↑ ${odds.upProb}%`
              : odds.lean === "down"
                ? `↓ ${odds.downProb}%`
                : `∿ ${odds.chopProb}%`}
          </em>
          <em
            className={`wm-chip ${
              gate.htf.confirm === "buy"
                ? "side-buy"
                : gate.htf.confirm === "sell"
                  ? "side-sell"
                  : ""
            }${gate.htf.aligned ? " armed" : ""}`}
            title={gate.htf.summary}
          >
            HTF {gate.htf.confirm === "buy" ? "↑" : gate.htf.confirm === "sell" ? "↓" : "—"}
          </em>
          {gate.vol.block && (
            <em className="wm-chip warm" title={gate.vol.reason}>
              VOL WAIT
            </em>
          )}
          <em
            className={`wm-chip ${
              piv.biasScore >= 35 && piv.bias !== "wait" ? `side-${piv.bias}` : ""
            }`}
            title={piv.leanLabel}
          >
            PP {piv.biasScore}%
          </em>
          <em className={`wm-chip side-${pre.side !== "none" ? pre.side : "none"}`}>
            Pre {pre.readiness}%
          </em>
          <em
            className={`wm-chip ${
              crash.armed
                ? `armed ${crash.side === "buy" ? "side-buy" : "side-sell"}`
                : crash.side === "buy"
                  ? "side-buy"
                  : crash.side === "sell"
                    ? "side-sell"
                    : ""
            }`}
          >
            Crash {crash.risk}%
          </em>
          <em className={`wm-chip ${force.armed ? "armed" : ""} ${force.side !== "none" ? `side-${force.side}` : ""}`}>
            Force {force.score}%
          </em>
          <em className={`wm-chip bias-${vision.bias}`}>
            Vision {biasAr} {vision.biasScore}%
          </em>
          {arb.bias !== "wait" && (
            <em className={`wm-chip armed side-${arb.bias}`}>
              {arb.source} · {arb.bias === "buy" ? "شراء" : "بيع"} {arb.confidence}%
            </em>
          )}
        </div>
        <div className="wave-monitor-actions">
          {onToggleFootprint && !waveFullscreen && (
            <button
              type="button"
              className={`ui-button ${footprintOpen ? "is-primary" : ""}`}
              onClick={onToggleFootprint}
            >
              {footprintOpen ? "إخفاء الشارت" : "إظهار الشارت"}
            </button>
          )}
          <button
            type="button"
            className={`ui-button ${waveFullscreen ? "is-primary" : ""}`}
            onClick={() => setWaveFullscreen(!waveFullscreen)}
            title={waveFullscreen ? "تصغير" : "ملء الشاشة"}
          >
            {waveFullscreen ? <Icon.Collapse /> : <Icon.Expand />}
            {waveFullscreen ? "تصغير" : "شاشة كاملة"}
          </button>
          <button
            type="button"
            className="ui-button"
            onClick={() => {
              setWaveFullscreen(false);
              setToolProfile("watch");
            }}
            title="العودة لرادار العشرين سهم"
          >
            Watch 20
          </button>
          <button
            type="button"
            className="ui-button"
            onClick={() => {
              setWaveFullscreen(false);
              setToolProfile("order-flow");
            }}
          >
            Order Flow
          </button>
        </div>
      </header>

      <ol className="sm-playbook-strip" aria-label="مراحل اللعب الذكي">
        {smart.stages.map((st) => (
          <li
            key={st.id}
            className={`${st.done ? "is-done" : ""} ${st.active ? "is-active" : ""}`}
          >
            <strong>{st.label}</strong>
            <span>{st.detail}</span>
          </li>
        ))}
      </ol>

      <div className="wave-monitor-grid has-odds">
        <div className="wave-monitor-slot wave-monitor-odds">
          <TrendOddsPanel large />
        </div>
        <div className="wave-monitor-slot wave-monitor-smart">
          <SmartMoneyPanel large />
        </div>
        <div className="wave-monitor-slot">
          <PivotLevelsPanel large />
        </div>
        <div className="wave-monitor-slot">
          <PreWavePanel large />
        </div>
        <div className="wave-monitor-slot">
          <CrashCatchPanel large />
        </div>
        <div className="wave-monitor-slot">
          <ForceFlowPanel large />
        </div>
        <div className="wave-monitor-slot">
          <WaveVisionPanel large />
        </div>
      </div>
    </section>
  );
}
