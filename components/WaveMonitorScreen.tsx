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

const IDLE_BELOW = 25;

interface Vote { key: string; name: string; side: -1 | 0 | 1; score: number; armed?: boolean }

/** One read of all engines: how many lean up, down, or have nothing to say. */
function Consensus({ votes }: { votes: Vote[] }) {
  const active = votes.filter((v) => v.side !== 0 && v.score >= 35);
  const up = active.filter((v) => v.side === 1).length;
  const down = active.filter((v) => v.side === -1).length;
  const neutral = votes.length - up - down;
  const verdict =
    up >= 3 && up >= down + 2 ? { t: "ميل صاعد", c: "is-up" }
      : down >= 3 && down >= up + 2 ? { t: "ميل هابط", c: "is-down" }
        : up >= 2 && down >= 2 ? { t: "تضارب — المحركات مختلفة", c: "is-mixed" }
          : { t: "انتظار — لا توافق كافٍ", c: "is-wait" };
  const total = votes.length;
  return (
    <div className={`wm-consensus ${verdict.c}`}>
      <div className="wm-cons-head">
        <small>توافق المحركات</small>
        <b>{verdict.t}</b>
        <span className="wm-cons-count">
          <span className="up">صعود <bdi>{up}</bdi></span> · <span className="down">هبوط <bdi>{down}</bdi></span> · <span>محايد <bdi>{neutral}</bdi></span>
        </span>
      </div>
      <div className="wm-cons-bar" dir="ltr" aria-hidden>
        <i className="down" style={{ width: `${(down / total) * 100}%` }} />
        <i className="neutral" style={{ width: `${(neutral / total) * 100}%` }} />
        <i className="up" style={{ width: `${(up / total) * 100}%` }} />
      </div>
      <div className="wm-cons-dots">
        {votes.map((v) => {
          const on = v.side !== 0 && v.score >= 35;
          return (
            <span
              key={v.key}
              className={`wm-dot ${on ? (v.side === 1 ? "up" : "down") : "off"}${v.armed ? " armed" : ""}`}
              title={`${v.name}: ${v.side === 1 ? "صعود" : v.side === -1 ? "هبوط" : "محايد"} ${v.score}%`}
            >
              <i />
              <span dir="ltr">{v.name}</span>
              <bdi dir="ltr">{v.score}%</bdi>
            </span>
          );
        })}
      </div>
    </div>
  );
}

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

  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const armed = pre.armed || crash.armed || force.armed || smart.armed;
  const warming = candleCount < 60;
  const enginesQuiet =
    pre.readiness === 0 &&
    crash.risk === 0 &&
    force.score === 0 &&
    vision.biasScore === 0 &&
    smart.readiness === 0;

  const sideOf = (x: string | undefined): Vote["side"] =>
    x === "buy" || x === "up" || x === "bullish" ? 1 : x === "sell" || x === "down" || x === "bearish" ? -1 : 0;
  const votes: Vote[] = [
    { key: "sm", name: "Smart Money", side: sideOf(smart.side), score: smart.readiness, armed: smart.armed },
    { key: "odds", name: "احتمال الاتجاه", side: sideOf(odds.lean), score: odds.confidence },
    { key: "htf", name: "الإطار الأعلى HTF", side: sideOf(gate.htf.confirm), score: gate.htf.confirm === "wait" ? 0 : gate.htf.aligned ? 70 : 45 },
    { key: "pp", name: "Pivot", side: sideOf(piv.bias), score: piv.biasScore },
    { key: "pre", name: "Pre-Wave", side: sideOf(pre.side), score: pre.readiness, armed: pre.armed },
    { key: "crash", name: "Crash Catch", side: sideOf(crash.side), score: crash.risk, armed: crash.armed },
    { key: "force", name: "Force Flow", side: sideOf(force.side), score: force.score, armed: force.armed },
    { key: "vision", name: "Wave Vision", side: sideOf(vision.bias), score: vision.biasScore },
  ];

  // Engines that only get a full card when they have something to say.
  const quietEngines: Array<{ key: string; label: string; score: number; idle: boolean; node: React.ReactNode }> = [
    { key: "pre", label: "Pre-Wave", score: pre.readiness, idle: !pre.armed && pre.readiness < IDLE_BELOW, node: <PreWavePanel large /> },
    { key: "crash", label: "Crash Catch", score: crash.risk, idle: !crash.armed && crash.risk < IDLE_BELOW, node: <CrashCatchPanel large /> },
    { key: "force", label: "Force Flow", score: force.score, idle: !force.armed && force.score < IDLE_BELOW, node: <ForceFlowPanel large /> },
    { key: "vision", label: "Wave Vision", score: vision.biasScore, idle: !vision.fresh && vision.biasScore < IDLE_BELOW, node: <WaveVisionPanel large /> },
  ];
  const shown = quietEngines.filter((e) => !e.idle || expanded[e.key]);
  const idle = quietEngines.filter((e) => e.idle && !expanded[e.key]);

  return (
    <section
      dir="rtl"
      className={`wave-monitor-screen${waveFullscreen ? " is-full" : ""}${armed ? " is-armed" : ""}`}
      aria-label="Wave monitor fullscreen"
    >
      <header className="wave-monitor-bar">
        <div className="wave-monitor-title">
          <Icon.Pulse />
          <strong>مراقبة الموجة</strong>
          <span className="wave-monitor-sym" dir="ltr">{symbol}</span>
          <em className="wm-chip" dir="ltr">{timeframe}</em>
          {warming && (
            <em className="wm-chip warm" title="جاري تحميل تاريخ الشموع للمحركات">
              تسخين <bdi>{candleCount}/60</bdi>
            </em>
          )}
          {!warming && enginesQuiet && marketType === "spot" && (
            <em className="wm-chip" title="سبوت بلا تصفية — Force يعتمد على الشريط">
              سبوت · شريط
            </em>
          )}
          {gate.vol.block && (
            <em className="wm-chip warm" title={gate.vol.reason}>
              تقلب مرتفع · انتظر
            </em>
          )}
          {arb.bias !== "wait" && (
            <em className={`wm-chip armed side-${arb.bias}`}>
              {arb.bias === "buy" ? "شراء" : "بيع"} <bdi dir="ltr">{arb.confidence}%</bdi> · <bdi dir="ltr">{arb.source}</bdi>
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

      <Consensus votes={votes} />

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

      {idle.length > 0 && (
        <div className="wm-quiet" aria-label="محركات هادئة">
          <span className="wm-quiet-l">محركات هادئة</span>
          {idle.map((e) => (
            <button key={e.key} type="button" className="wm-quiet-chip" onClick={() => setExpanded((x) => ({ ...x, [e.key]: true }))} title="اضغط لعرض البطاقة كاملة">
              <span dir="ltr">{e.label}</span> <bdi dir="ltr">{e.score}%</bdi>
            </button>
          ))}
          <small>تظهر البطاقة تلقائياً عندما يجهز المحرك إشارة</small>
        </div>
      )}

      <div className="wave-monitor-grid wm-v2">
        <div className="wave-monitor-slot wave-monitor-odds">
          <TrendOddsPanel large />
        </div>
        <div className="wave-monitor-slot wave-monitor-smart">
          <SmartMoneyPanel large hideStages />
        </div>
        <div className="wave-monitor-slot">
          <PivotLevelsPanel large />
        </div>
        {shown.map((e) => (
          <div key={e.key} className="wave-monitor-slot">
            {e.node}
            {e.idle && expanded[e.key] ? (
              <button type="button" className="wm-collapse" onClick={() => setExpanded((x) => ({ ...x, [e.key]: false }))}>طيّ</button>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
