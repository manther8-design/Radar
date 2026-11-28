"use client";

import React from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { useSessionStore } from "@/lib/session/SessionContext";
import { Icon } from "@/components/ui/Icons";
import { Panel } from "@/components/ui/Primitives";

export default function WaveVisionPanel({ large = false }: { large?: boolean }) {
  const vision = useAlertStore((s) => s.liveWaveVision);
  const symbol = useSessionStore((s) => s.symbol);
  const biasAr =
    vision.bias === "bullish" ? "صاعد" : vision.bias === "bearish" ? "هابط" : "عرضي";

  return (
    <Panel
      title="Wave Vision"
      icon={<Icon.Pulse />}
      subtitle={`${symbol} · انحياز ونبض الموجة`}
      className={`wave-vision-panel bias-${vision.bias}${large ? " is-large" : ""}`}
    >
      <div className="wave-engine-body" dir="rtl">
        <div className="we-hero">
          <span className="we-pill warm">
            {biasAr} {vision.biasScore}%
          </span>
          <span className="we-meta">نبض {vision.pulse} · ثقة {vision.confidence}%</span>
        </div>
        <p className="we-summary">{vision.summary}</p>
        {vision.fresh && ((vision.fresh.side === "buy" && vision.pulse < 0) || (vision.fresh.side === "sell" && vision.pulse > 0)) && (
          <p className="we-summary" style={{ fontSize: 11, opacity: 0.78 }}>
            ⚠️ تنبيه: الإشارة اللحظية تعاكس نبض الموجة الحالي ({vision.pulse}) — انتظر تأكيد الانحياز.
          </p>
        )}
        <div className="we-meter">
          <div style={{ width: `${vision.biasScore}%` }} />
        </div>
        {vision.fresh && (
          <div className={`we-fresh side-${vision.fresh.side}`}>
            <strong>
              {vision.fresh.side === "buy" ? "شراء" : "بيع"} · {vision.fresh.tag}
            </strong>
            <em>
              {vision.fresh.reason} · توافق {vision.fresh.confluence}% · عنف {vision.fresh.aggression}
            </em>
          </div>
        )}
        <ul className="we-factors">
          {vision.signals.slice(0, 4).map((s, i) => (
            <li key={`${s.tag}-${s.index}-${i}`}>
              <span>
                {s.tag} · {s.reason}
                <small>
                  توافق {s.confluence}% · عنف {s.aggression}
                </small>
              </span>
              <b className={s.side === "buy" ? "tone-buy" : "tone-sell"}>
                {s.side === "buy" ? "↑" : "↓"}
              </b>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
